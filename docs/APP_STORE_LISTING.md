# Brain Battle App Store listing

Draft for the first public iPhone release. Verify the wording against the signed candidate before entering it in App Store Connect.

| Field | Proposed value |
| --- | --- |
| App name | Brain Battle |
| Subtitle | Memory & Reaction Duels |
| Primary category | Games |
| Secondary category | Leave the optional second top-level category blank. Select Casual and Puzzle as Games subcategories. |
| Promotional text | Play seven quick games for memory, reaction, attention, and mental math. Practice solo or invite up to seven friends and switch games in the same room. |
| Search keywords | friends,party,multiplayer,reflex,attention,tiles,cubes,digits,patterns,quick,speed,solo |
| Copyright | Confirm the first publication year and the rights holder's legal name. Enter the year followed by that name. |
| Support URL | [https://brain-battle-support.onrender.com/support](https://brain-battle-support.onrender.com/support) |
| Privacy Policy URL | [https://brain-battle-support.onrender.com/privacy](https://brain-battle-support.onrender.com/privacy) |
| Marketing URL | Optional. [https://brain-battle-support.onrender.com/](https://brain-battle-support.onrender.com/) |

## Description

Challenge your friends to quick games of memory, reaction speed, and attention. Create a private room, share the code, and play with two to eight people. Switch games with the same group using one room code, or practice on your own and chase a personal best.

- **Counting Boxes** · Look around a stack of cubes and enter the total.
- **Visual Memory** · Memorize the highlighted tiles and recreate the pattern.
- **Number Memory** · Recall a growing string of digits in the right order.
- **Reaction Time** · Wait for the go cue, then tap as fast as you can.
- **Odd One Out** · Find the tile that differs from the rest.
- **Quick Math** · Solve as many arithmetic problems as you can in 30 seconds.
- **Object Memory** · Remember exact illustrated objects and tell lookalikes apart.
- **Mixed Battle** · Play all seven games with friends and see the combined standings.

Create a guest profile with a display name, customize your avatar, and see saved results in your profile. Brain Battle saves your history and personal bests online. Gameplay requires an internet connection.

## App Store Connect worksheets

| Item | Evidence and decision |
| --- | --- |
| Age rating | Complete the live questionnaire for each relevant storefront. Players share a moderated display name and scores in private code-based rooms. There is no chat, public feed, direct messaging, media upload, location sharing, purchases, wagering, ads or age assurance in this build. Apple describes its User-Generated Content rating descriptor in terms of broad distribution. Judge the actual private-room behavior against the live form, and assess multiplayer interaction independently. The app contains fixed links to its policy, support and terms. Confirm the audience and storefronts before answering or choosing a rating override or Kids category. |
| Export compliance | Source uses system HTTPS/WSS and Keychain. The Release plist declares `ITSAppUsesNonExemptEncryption=false`. Check the final binary and linked SDKs before confirming the owner's encryption and distribution answers. |
| Content rights | Review the [asset and license inventory](ASSET_LICENSE_INVENTORY.md). Confirm rights in the app name, artwork, bundled code and eventual marketing materials, then answer the live Content Rights question for the final build and intended territories. |
| App Privacy | Proposed collection includes Name, User ID, Gameplay Content, Product Interaction and Other User Content for App Functionality. These are linked to the guest. Source shows no tracking. Confirm hosting, support, diagnostics and retained network metadata before making the final declarations. See the [privacy worksheet](APP_STORE_PRIVACY_DISCLOSURES.md). |
| Accessibility | End-to-end support for optional Accessibility Nutrition Labels remains unverified. Use the [device checklist](IOS_RELEASE_CHECKLIST.md) before selecting VoiceOver, Voice Control, Larger Text, Dark Interface, Sufficient Contrast or Reduced Motion. Visual puzzles and precise timing have known constraints. |
| Screenshots and optional previews | Capture the signed app after the visual identity decision. Capture the Social Rivalry Home, a Friends lobby, active mini-games and the results screen using disposable player names. Check the supported screenshot slots when submitting. Apple has announced an iPhone Duo screenshot requirement for submissions beginning in April 2027. |

[Apple category guidance](https://developer.apple.com/app-store/categories/) · [Apple version information and field limits](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information) · [Age rating definitions](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions) · [Export compliance documentation](https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption) · [Accessibility Nutrition Labels](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/overview-of-accessibility-nutrition-labels) · [App Store Connect release notes](https://developer.apple.com/help/app-store-connect/release-notes/)
