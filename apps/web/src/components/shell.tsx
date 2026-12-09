'use client';
import Link from 'next/link';
import { Brain, ChevronRight, Sparkles } from 'lucide-react';
import { LegalLinks } from './legal-links';
import type { Profile } from '@brain/shared';
export function Header({
  profile,
  onProfile,
}: {
  profile?: Profile | null;
  onProfile?: () => void;
}) {
  return (
    <header className="site-header">
      <Link href="/" className="brand" aria-label="Brain Battle home">
        <span className="brand-icon">
          <Brain size={24} />
        </span>
        brain<span className="brand-second">battle</span>
      </Link>
      <nav aria-label="Main navigation">
        <Link href="/#games" className="nav-games">
          The games
        </Link>
        <button className="profile-button" onClick={onProfile} disabled={!onProfile}>
          <span className="avatar" aria-hidden="true">{profile?.name[0]?.toUpperCase() ?? 'G'}</span>
          <span>{profile?.name ?? 'Guest player'}</span>
          <ChevronRight size={15} />
        </button>
      </nav>
    </header>
  );
}
export function Footer() {
  return (
    <footer className="site-footer">
      <Link href="/" className="footer-brand">
        <Brain size={19} /> A little friendly brain power.
      </Link>
      <span>
        Built for curious minds <Sparkles size={14} />
      </span>
      <span>An independent multiplayer game.</span>
      <LegalLinks label="Footer legal links" />
    </footer>
  );
}
