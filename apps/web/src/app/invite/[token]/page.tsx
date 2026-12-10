'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, Clock3, LoaderCircle, Swords } from 'lucide-react';
import type { InvitationView, MatchView, Profile } from '@brain/shared';
import { api, browserDeletion, createGuest, ensureSession, RequestError } from '../../../lib/api';
import { Header, Footer } from '../../../components/shell';
import { CubeArt } from '../../../components/cubes';
export default function InvitationPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [invitation, setInvitation] = useState<InvitationView | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    void ensureSession().catch((error) => {
      if (error instanceof RequestError && error.code === 'guest_missing') return null;
      throw error;
    }).then(async (p) => [await api<InvitationView>(`/invitations/${token}`), p] as const)
      .then(([i, p]) => {
        if (!active) return;
        setInvitation(i);
        setProfile(p);
      })
      .catch((e) => { if (active) setError(e.message); });
    const accountChanged = () => {
      const deletion = browserDeletion();
      if (!deletion.pending && !deletion.deleted) return;
      active = false;
      setProfile(null);
      setInvitation(null);
      router.replace('/');
    };
    window.addEventListener('storage', accountChanged);
    return () => {
      active = false;
      window.removeEventListener('storage', accountChanged);
    };
  }, [token, attempt]);
  return (
    <>
      <Header profile={profile} />
      <main className="invite-main">
        <section className="invite-card">
          <div className="invite-art">
            <CubeArt hero />
            <span className="invite-spark">✳</span>
          </div>
          <div className="invite-content">
            <span className="eyebrow muted">A FRIENDLY CHALLENGE HAS ARRIVED</span>
            <h1>
              {invitation
                ? `${invitation.hostName} thinks you’re up for it.`
                : 'A little brain battle?'}
            </h1>
            <p>
              Five rounds of Counting Boxes. The same puzzles, your own clock. Think you can take
              the top spot?
            </p>
            <div className="invite-facts">
              <span>
                <Swords size={17} /> 1 vs. 1
              </span>
              <span>
                <Clock3 size={17} /> Play on your own time
              </span>
            </div>
            {error && (
              <div className="error-banner" role="alert">
                {error}
                {/* Loading failed before the invitation arrived; without a retry the page is a dead end. */}
                {!invitation && <button onClick={() => setAttempt((n) => n + 1)}>Try again</button>}
              </div>
            )}
            {invitation?.expired ? (
              <p className="expired-message">
                This invitation has expired. Ask your friend for a rematch.
              </p>
            ) : (
              <button
                className="button button-dark"
                disabled={!invitation || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    if (!profile) await createGuest();
                    const match = await api<MatchView>(`/invitations/${token}/claim`, 'POST');
                    router.push(`/match/${match.id}`);
                  } catch (e) {
                    setError((e as Error).message);
                    setBusy(false);
                  }
                }}
              >
                {busy ? <LoaderCircle size={18} className="spin" /> : <Swords size={18} />}{' '}
                {invitation?.claimed ? 'Open this challenge' : 'Challenge accepted'}
                <ArrowRight size={18} />
              </button>
            )}
            <small>
              {invitation?.claimed
                ? 'This link has been claimed. Only the two players can open the match.'
                : 'Accepting creates a guest profile if you are new. We save your guest profile and gameplay history online.'}
            </small>
            <Link className="back-link" href="/">
              Back to the playground
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
