'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowRight,
  ArrowUpRight,
  Box,
  Check,
  Clock3,
  Copy,
  Flame,
  Grid3X3,
  Link2,
  LoaderCircle,
  MousePointer2,
  Play,
  Sparkles,
  Swords,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { MatchSummary, MatchView, Profile } from '@brain/shared';
import { Header, Footer } from '../components/shell';
import { BlockedPlayers } from '../components/player-safety';
import { LegalLinks } from '../components/legal-links';
import { CubeArt } from '../components/cubes';
import { allocateMatch, api, browserDeletion, createGuest, ensureSession, finishBrowserDeletion, recordBrowserDeletion, RequestError, resetGuestSession, type BrowserDeletion } from '../lib/api';

export default function Home() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [recent, setRecent] = useState<MatchSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<'live' | 'profile' | null>(null);
  const [name, setName] = useState('');
  const [pending, setPending] = useState<BrowserDeletion | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [confirmDeletion, setConfirmDeletion] = useState(false);
  const [recovery, setRecovery] = useState<string>();
  const deletionRequest = useRef(false);
  const dialogRef = useRef<HTMLElement>(null);
  // Keyboard support for the modal: move focus in, close on Escape, keep Tab inside, restore focus.
  useEffect(() => {
    if (!modal) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const focusable = () =>
      Array.from(dialog?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
      ) ?? []);
    if (dialog && !dialog.contains(document.activeElement)) {
      const first = focusable().find((el) => !el.classList.contains('modal-close'));
      (first ?? dialog).focus();
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setModal(null);
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) return;
      const [first, last] = [items[0], items[items.length - 1]];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, [modal]);
  async function connect(startFresh = false) {
    try {
      const p = await (startFresh ? createGuest() : ensureSession());
      const deletion = browserDeletion();
      if (deletion.pending || deletion.deleted) return;
      setProfile(p);
      setName(p.name);
      const history = await api<MatchSummary[]>('/matches');
      if (browserDeletion().pending || browserDeletion().deleted) return;
      setRecent(history);
      setDeleted(false);
      setRecovery(undefined);
      setError('');
    } catch (e) {
      if (e instanceof RequestError && ['guest_terminal', 'guest_restricted'].includes(e.code ?? ''))
        setRecovery(e.code);
      if (e instanceof RequestError && e.code === 'guest_missing' && !startFresh) return;
      setError((e as Error).message);
    }
  }
  async function checkDeletion(record: BrowserDeletion) {
    if (deletionRequest.current) return;
    deletionRequest.current = true;
    setDeleting(true);
    setError('');
    setPending(record);
    setProfile(null);
    setRecent([]);
    setName('');
    setModal(null);
    try {
      if (await finishBrowserDeletion(record)) {
        setPending(null);
        setDeleted(true);
      } else {
        setError('Your account is locked while deletion finishes. Check again in a minute.');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDeleting(false);
      deletionRequest.current = false;
    }
  }
  useEffect(() => {
    const sync = () => {
      const state = browserDeletion();
      if (state.pending || state.deleted) {
        setProfile(null);
        setRecent([]);
        setName('');
        setModal(null);
        setPending(state.pending);
        setDeleted(state.deleted);
      }
      return state;
    };
    const state = sync();
    if (state.pending) void checkDeletion(state.pending);
    else if (!state.deleted) void connect();
    const onStorage = () => { sync(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  async function create(mode: 'challenge' | 'solo') {
    if (busy || pending || deleted || recovery) return;
    setBusy(true);
    setError('');
    try {
      if (!profile) setProfile(await createGuest());
      const match = await allocateMatch<MatchView>('/matches', { mode });
      router.push(`/match/${match.id}`);
    } catch (e) {
      if (e instanceof RequestError && ['guest_terminal', 'guest_restricted'].includes(e.code ?? '')) setRecovery(e.code);
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <>
      <Header profile={profile} onProfile={profile ? () => {
        setConfirmDeletion(false);
        setError('');
        setModal('profile');
      } : undefined} />
      <main className="home-main">
        {pending && (
          <div className="error-banner" role="status">
            <span>{deleting ? 'Deleting your guest account…' : 'Account deletion is awaiting confirmation.'}</span>
            <button disabled={deleting} onClick={() => void checkDeletion(pending)}>Check deletion</button>
          </div>
        )}
        {deleted && (
          <div className="error-banner" role="status">
            <span>Your guest account was deleted.</span>
            <button disabled={busy} onClick={async () => {
              setBusy(true);
              try { await connect(true); } finally { setBusy(false); }
            }}>Create Guest Profile</button>
          </div>
        )}
        {!profile && !pending && !deleted && !recovery && (
          <section aria-label="Guest account">
            <p>Creating a guest saves your profile and gameplay history online.</p>
            <LegalLinks label="Before creating a guest account" />
            <button className="button" disabled={busy} onClick={async () => {
              setBusy(true);
              try { await connect(true); } finally { setBusy(false); }
            }}>Create Guest Profile</button>
          </section>
        )}
        {recovery && !pending && !deleted && (
          <section aria-label="Guest account recovery">
            <p>Use your original browser to retry. Support can help with access and deletion requests.</p>
            <LegalLinks label="Guest account help" />
            {recovery === 'guest_terminal' && <button className="button" onClick={async () => {
              if (!window.confirm('Starting fresh may permanently remove access to your previous guest history. Continue?')) return;
              try { await resetGuestSession(); setRecovery(undefined); setError(''); }
              catch (problem) { setError((problem as Error).message); }
            }}>Start Fresh</button>}
            {recovery === 'guest_restricted' && <button className="button" onClick={async () => {
              if (!window.confirm('Permanently delete your guest account and its history?')) return;
              try {
                const { id } = await api<{ id: string }>('/profile/identity');
                await checkDeletion(await recordBrowserDeletion(id));
              } catch (problem) { setError((problem as Error).message); }
            }}>Delete Account</button>}
          </section>
        )}
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="status-dot" /> A LITTLE COMPETITION. A LOT OF BRAIN POWER.
            </div>
            <h1>
              Small games.
              <br />
              Big <span className="highlight-word">brain</span>
              <br className="desktop-break" /> energy<span className="orange-period">.</span>
            </h1>
            <p className="hero-description">
              Give your brain a playful workout. Challenge your friends, beat your best, and make
              every little victory count.
            </p>
            <button
              className="button button-dark hero-cta"
              onClick={() => create('challenge')}
              disabled={busy}
            >
              {busy ? <LoaderCircle className="spin" size={19} /> : <Swords size={19} />} Challenge
              a friend <ArrowUpRight size={19} />
            </button>
            <div className="hero-footnote">
              <span>
                <Check size={14} /> No sign-up needed
              </span>
              <span>
                <Clock3 size={14} /> Just a few minutes
              </span>
            </div>
          </div>
          <div className="hero-art" aria-label="Counting Boxes game illustration">
            <div className="art-grid" />
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <span className="art-label">
              <span className="mini-dot" /> YOUR NEXT FRIENDLY RIVALRY
            </span>
            <div className="floating-label label-count">
              <Box size={19} />
              <div>
                <small>LOOK CLOSELY</small>
                <strong>Count every cube.</strong>
              </div>
              <Sparkles size={18} />
            </div>
            <CubeArt hero />
            <div className="floating-label label-you">
              <span className="avatar purple">Y</span>
              <div>
                <small>YOU vs. YOUR FRIEND</small>
                <strong>Let the brain battle begin.</strong>
              </div>
              <span className="little-lightning">
                <Zap size={17} fill="currentColor" />
              </span>
            </div>
            <span className="art-spark spark-one">✳</span>
            <span className="art-spark spark-two">✦</span>
            <span className="art-corner">01 / COUNTING BOXES</span>
          </div>
        </section>
        <section className="play-section" aria-labelledby="play-heading">
          <div className="section-top">
            <div>
              <span className="eyebrow muted">READY, SET, THINK.</span>
              <h2 id="play-heading">Pick your kind of competition.</h2>
            </div>
            <span className="section-aside">One brain. Plenty of ways to play.</span>
          </div>
          <div className="mode-grid">
            <button className="mode-card live-card" onClick={() => setModal('live')}>
              <span className="mode-icon">
                <Swords size={24} />
              </span>
              <span className="mode-kicker">
                <span className="coming-pill">ON IPHONE</span>
              </span>
              <h3>Live Battle</h3>
              <p>
                Same room. Same clock.
                <br />A real-time race with your people.
              </p>
              <span className="card-bottom">
                <span>
                  <Users size={14} /> 2–8 players
                </span>
                <span className="circle-arrow">
                  <ArrowUpRight size={20} />
                </span>
              </span>
            </button>
            <button
              className="mode-card challenge-card"
              onClick={() => create('challenge')}
              disabled={busy}
            >
              <span className="mode-icon">
                <Link2 size={24} />
              </span>
              <span className="mode-kicker">
                YOUR FRIEND. THEIR OWN TIME. <span className="available-dot" />
              </span>
              <h3>Challenge Friend</h3>
              <p>
                Set the score. Send a link.
                <br />
                See who comes out on top.
              </p>
              <span className="card-bottom">
                <span>
                  <Users size={14} /> 1 vs. 1 · Play anytime
                </span>
                <span className="circle-arrow">
                  <ArrowUpRight size={20} />
                </span>
              </span>
            </button>
            <button className="mode-card solo-card" onClick={() => create('solo')} disabled={busy}>
              <span className="mode-icon">
                <Flame size={24} />
              </span>
              <span className="mode-kicker">YOU vs. YOU</span>
              <h3>Solo Practice</h3>
              <p>
                A little warm-up goes a long way.
                <br />
                Find your focus and beat your best.
              </p>
              <span className="card-bottom">
                <span>
                  <Play size={14} /> No pressure. Just progress.
                </span>
                <span className="circle-arrow">
                  <ArrowUpRight size={20} />
                </span>
              </span>
            </button>
          </div>
        </section>
        {error && (
          <div className="error-banner" role="alert">
            {error}
            <button onClick={() => void connect()}>Reconnect</button>
          </div>
        )}
        {recent.length > 0 && (
          <section className="recent-section">
            <div className="section-top">
              <h2>Pick up where you left off.</h2>
              <span className="section-aside">Your recent battles</span>
            </div>
            <div className="recent-list">
              {recent.map((m) => (
                <Link href={`/match/${m.id}`} key={m.id}>
                  <span className="recent-icon">
                    <Box size={19} />
                  </span>
                  <span>
                    <strong>
                      {m.mode === 'solo'
                        ? 'Solo practice'
                        : m.opponent
                          ? `You vs. ${m.opponent}`
                          : 'Your open challenge'}
                    </strong>
                    <small>Counting Boxes · {new Date(m.createdAt).toLocaleDateString()}</small>
                  </span>
                  <ArrowRight size={19} />
                </Link>
              ))}
            </div>
          </section>
        )}
        <section className="games-section" id="games">
          <div className="section-top">
            <div>
              <span className="eyebrow muted">TINY CHALLENGES. BIG SATISFACTION.</span>
              <h2>Meet your brain’s new playground.</h2>
            </div>
          </div>
          <div className="games-grid">
            <button className="game-tile" onClick={() => create('solo')} disabled={busy}>
              <span className="game-tile-art cubes-mini">
                <Box size={54} strokeWidth={1.3} />
                <span className="game-live-badge">PLAY NOW</span>
              </span>
              <span className="game-tile-info">
                <span>
                  <strong>Counting Boxes</strong>
                  <small>Spatial reasoning · Attention</small>
                </span>
                <ArrowUpRight size={19} />
              </span>
            </button>
            <div className="game-tile upcoming">
              <span className="game-tile-art reaction-mini">
                <Zap size={58} strokeWidth={1.3} />
                <span className="game-live-badge">ON IPHONE</span>
              </span>
              <span className="game-tile-info">
                <span>
                  <strong>Reaction Time</strong>
                  <small>Speed · Reflexes</small>
                </span>

              </span>
            </div>
            <div className="game-tile upcoming">
              <span className="game-tile-art sequence-mini">
                <Grid3X3 size={58} strokeWidth={1.3} />
                <span className="game-live-badge">ON IPHONE</span>
              </span>
              <span className="game-tile-info">
                <span>
                  <strong>Visual Memory</strong>
                  <small>Memory · Focus</small>
                </span>

              </span>
            </div>
          </div>
        </section>
        <div className="friendly-note">
          <span className="note-icon">✳</span>
          <p>
            A quick game with a friend.
            <br />
            <strong>Bragging rights are a nice bonus.</strong>
          </p>
          <span className="note-line" />
          <span className="note-detail">
            5 quick rounds. A fresh challenge every time.
            <br />
            Bring a friend. We’ll bring the cubes.
          </span>
        </div>
      </main>
      <Footer />
      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(null)}>
          <section
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-title"
            className="modal"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="modal-close"
              aria-label="Close dialog"
              onClick={() => setModal(null)}
            >
              <X size={20} />
            </button>
            {modal === 'live' ? (
              <>
                <span className="mode-icon">
                  <Swords size={26} />
                </span>
                <h2 id="modal-title">Play live on iPhone</h2>
                <p>
                  Live rooms for 2–8 players are available in Brain Battle for iPhone. On the web, send a friend a five-round Counting Boxes challenge and play on your own schedules.
                </p>
                <button
                  className="button button-dark"
                  onClick={() => {
                    setModal(null);
                    void create('challenge');
                  }}
                >
                  Create a challenge <ArrowRight size={17} />
                </button>
              </>
            ) : (
              <>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (savingName) return;
                  setSavingName(true);
                  setError('');
                  try {
                    const updated = await api<Profile>('/profile', 'PATCH', { name });
                    const deletion = browserDeletion();
                    if (deletion.pending || deletion.deleted) return;
                    setProfile(updated);
                    setModal(null);
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setSavingName(false);
                  }
                }}
              >
                <h2 id="modal-title">Make a name for yourself.</h2>
                <p>
                  Your guest profile is saved online. Pick a name your friends will
                  recognize.
                </p>
                <label className="field-label" htmlFor="player-name">
                  PLAYER NAME
                </label>
                <input
                  id="player-name"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  minLength={2}
                  maxLength={24}
                  required
                />
                {/* The page banner sits behind the backdrop, so surface failures inside the dialog too. */}
                {error && (
                  <p className="error-banner" role="alert">
                    {error}
                  </p>
                )}
                <button className="button button-dark" type="submit" disabled={savingName}>
                  {savingName ? 'Saving…' : 'Save player name'} <Check size={17} />
                </button>
              </form>
              <LegalLinks label="Guest profile legal links" />
              <BlockedPlayers />
              {confirmDeletion ? (
                <section aria-label="Confirm account deletion">
                  <p>Your guest profile, solo history and saved answers will be deleted. Shared results may remain under an anonymous label so friends can keep their scores. This cannot be undone.</p>
                  <button className="button" disabled={deleting || !profile} onClick={async () => {
                    if (!profile || deletionRequest.current) return;
                    try { await checkDeletion(await recordBrowserDeletion(profile.id)); }
                    catch { setError('Allow browser storage before trying to delete your account again.'); }
                  }}>Permanently Delete Account</button>
                  <button className="button" onClick={() => setConfirmDeletion(false)}>Cancel</button>
                </section>
              ) : (
                <button className="button" onClick={() => setConfirmDeletion(true)}>Delete Account</button>
              )}
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
