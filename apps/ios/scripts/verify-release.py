#!/usr/bin/env python3
"""Check the checked-in project or add --app to inspect a local signed archive."""
import argparse
import json
import plistlib
import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT / "BrainBattle.xcodeproj"
RESOURCES = ROOT / "BrainBattle/Resources"
DECLARATIONS = {
    "NSPrivacyCollectedDataTypeUserID",
    "NSPrivacyCollectedDataTypeName",
    "NSPrivacyCollectedDataTypeGameplayContent",
    "NSPrivacyCollectedDataTypeProductInteraction",
    "NSPrivacyCollectedDataTypeOtherUserContent",
}


def require(condition, problem):
    if not condition:
        raise SystemExit(problem)


def plist(path):
    return plistlib.loads(path.read_bytes())


def verify_release_info(info):
    forbidden = [
        key for key in info
        if key.startswith("NS") and key.endswith("UsageDescription")
        or key in ("NSBonjourServices", "UIBackgroundModes")
    ]
    require(not forbidden, "Remove unexpected permission or background declarations from Release.")
    require(not info.get("NSAppTransportSecurity"), "Release must use default ATS protections.")
    require(info.get("UILaunchScreen", {}).get("UIColorName") == "LaunchBackground",
            "The app must specify the LaunchBackground launch screen.")
    require(info.get("ITSAppUsesNonExemptEncryption") is False, "Review the app's encryption declaration.")


def verify_manifest(manifest):
    require(manifest.get("NSPrivacyTracking") is False and not manifest.get("NSPrivacyTrackingDomains"),
            "Unexpected tracking declaration.")
    reasons = {entry["NSPrivacyAccessedAPIType"]: entry["NSPrivacyAccessedAPITypeReasons"]
               for entry in manifest["NSPrivacyAccessedAPITypes"]}
    require(reasons == {"NSPrivacyAccessedAPICategoryUserDefaults": ["CA92.1"],
                        "NSPrivacyAccessedAPICategorySystemBootTime": ["35F9.1"]},
            "Review required-reason API declarations.")
    data = manifest["NSPrivacyCollectedDataTypes"]
    require({entry["NSPrivacyCollectedDataType"] for entry in data} == DECLARATIONS,
            "Review the collected data declarations.")
    require(all(entry["NSPrivacyCollectedDataTypeLinked"] is True
                and entry["NSPrivacyCollectedDataTypeTracking"] is False
                and entry["NSPrivacyCollectedDataTypePurposes"] ==
                ["NSPrivacyCollectedDataTypePurposeAppFunctionality"] for entry in data),
            "Review the purpose, linkage or tracking of collected data.")


def setting(config, name):
    for line in (ROOT / "Configuration" / f"{config}.xcconfig").read_text().splitlines():
        key, _, value = line.partition("=")
        if key.strip() == name:
            return value.strip().replace("$()", "")
    return ""


def https_origin(value):
    if not value:
        return False
    parsed = urlsplit(value)
    host = (parsed.hostname or "").lower()
    return (parsed.scheme == "https" and "." in host and ":" not in host
            and not host.endswith((".local", ".localhost", ".invalid"))
            and not re.fullmatch(r"\d+(?:\.\d+){3}", host)
            and parsed.username is None and parsed.password is None
            and not parsed.query and not parsed.fragment and parsed.path in ("", "/"))


def check_source():
    standard = plist(RESOURCES / "Info.plist")
    debug = plist(RESOURCES / "Info-Debug.plist")
    verify_release_info(standard)
    require(debug.pop("NSAppTransportSecurity", {}).get("NSAllowsLocalNetworking") is True
            and bool(debug.pop("NSLocalNetworkUsageDescription", "")),
            "Debug needs its LAN configuration for local development.")
    require(debug == standard, "Debug and Release should differ only in their LAN declarations.")
    verify_manifest(plist(RESOURCES / "PrivacyInfo.xcprivacy"))

    result = subprocess.check_output(
        ["plutil", "-convert", "json", "-o", "-", str(PROJECT / "project.pbxproj")]
    )
    objects = json.loads(result)["objects"]
    app_target = next(obj for obj in objects.values()
                      if obj["isa"] == "PBXNativeTarget" and obj["name"] == "BrainBattle")
    config_list = objects[app_target["buildConfigurationList"]]["buildConfigurations"]
    configs = {objects[ref]["name"]: objects[ref]["buildSettings"] for ref in config_list}
    for name, settings in configs.items():
        filename = "Info-Debug.plist" if name == "Debug" else "Info.plist"
        require(settings.get("INFOPLIST_FILE") == f"BrainBattle/Resources/{filename}",
                f"{name} selects the wrong Info.plist.")
        require(str(settings.get("TARGETED_DEVICE_FAMILY")) == "1"
                and settings.get("IPHONEOS_DEPLOYMENT_TARGET") == "18.0",
                "Review the intended iPhone and minimum OS settings.")
        require(not settings.get("CODE_SIGN_ENTITLEMENTS")
                and settings.get("CODE_SIGN_ENTITLEMENTS[sdk=iphonesimulator*]") ==
                "Configuration/Simulator.entitlements",
                "Simulator Keychain entitlements must stay Simulator-only.")
    require(configs["Release"].get("SWIFT_OPTIMIZATION_LEVEL") == "-O"
            and configs["Release"].get("ENABLE_TESTABILITY") == "NO"
            and not setting("Release", "SWIFT_ACTIVE_COMPILATION_CONDITIONS"),
            "Release must use optimization and exclude Debug compilation flags.")
    scheme = ElementTree.parse(PROJECT / "xcshareddata/xcschemes/BrainBattle.xcscheme")
    require(all(scheme.find(f"./{action}").get("buildConfiguration") == configuration
                for action, configuration in (("LaunchAction", "Debug"), ("TestAction", "Debug"),
                                               ("ArchiveAction", "Release"))),
            "The shared scheme must run and test with Debug and archive with Release.")
    packaged = {
        objects[objects[ref]["fileRef"]].get("path")
        for phase in app_target["buildPhases"]
        if objects[phase]["isa"] == "PBXResourcesBuildPhase"
        for ref in objects[phase]["files"]
    }
    require("BrainBattle/Resources/PrivacyInfo.xcprivacy" in packaged
            and "BrainBattle/Resources/Assets.xcassets" in packaged
            and "BrainBattle/Resources/Info-Debug.plist" not in packaged,
            "Check the native resource phase.")
    icon = RESOURCES / "Assets.xcassets/AppIcon.appiconset/AppIcon.png"
    icon_info = subprocess.check_output(["sips", "-g", "pixelWidth", "-g", "pixelHeight",
                                         "-g", "hasAlpha", str(icon)], text=True)
    require(all(key in icon_info for key in ("pixelWidth: 1024", "pixelHeight: 1024", "hasAlpha: no")),
            "The app icon must be opaque and 1024 by 1024.")
    require(https_origin(setting("Release", "BRAIN_API_ORIGIN")), "Release API origin must be public HTTPS.")
    print("Source project, permission split, icon and privacy declarations passed.")
    if not https_origin(setting("Release", "BRAIN_LEGAL_ORIGIN")):
        print("Submission gate: configure and verify the public legal origin before archiving.")
    return configs["Release"]


def check_app(app, legal, api, release):
    info = plist(app / "Info.plist")
    verify_release_info(info)
    verify_manifest(plist(app / "PrivacyInfo.xcprivacy"))
    require(https_origin(legal) and info.get("BrainLegalOrigin", "").rstrip("/") == legal.rstrip("/"),
            "The archived legal origin must match the owner-approved HTTPS origin.")
    require(https_origin(api) and info.get("BrainAPIOrigin", "").rstrip("/") == api.rstrip("/")
            and https_origin(info.get("BrainWebOrigin")), "Unexpected Release API or invitation origin.")
    require(info.get("CFBundleIdentifier") == release["PRODUCT_BUNDLE_IDENTIFIER"]
            and info.get("CFBundleShortVersionString") == release["MARKETING_VERSION"]
            and info.get("CFBundleVersion") == release["CURRENT_PROJECT_VERSION"]
            and info.get("MinimumOSVersion") == release["IPHONEOS_DEPLOYMENT_TARGET"],
            "The archive identity, version, build or minimum iOS version differs from the project.")
    sdk = re.fullmatch(r"iphoneos(\d+)(?:\.\d+)*", info.get("DTSDKName", ""))
    require(sdk and int(sdk[1]) >= 26, "Verify the archive against Apple's current iOS SDK minimum.")
    if int(sdk[1]) < 27:
        print("Before an April 2027 or later submission, check Apple's iOS 27 SDK minimum.")
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
    signed = subprocess.check_output(["codesign", "-d", "--entitlements", ":-", str(app)])
    entitlements = plistlib.loads(signed)
    require(not entitlements.get("get-task-allow")
            and not any(group.startswith("LOCALTEST.") for group in entitlements.get("keychain-access-groups", [])),
            "The archive includes Debug signing or Simulator entitlements.")
    print("Signed bundle structure passed. Verify public endpoints and validate the archive in Xcode Organizer.")


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--app", type=Path, help="Path to Products/Applications/BrainBattle.app inside the archive")
parser.add_argument("--legal", help="Owner-approved public HTTPS origin")
parser.add_argument("--api", default=setting("Release", "BRAIN_API_ORIGIN"), help="Approved API origin")
args = parser.parse_args()
release_settings = check_source()
if args.app:
    check_app(args.app, args.legal, args.api, release_settings)
