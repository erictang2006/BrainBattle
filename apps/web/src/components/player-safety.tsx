'use client';

import { useState } from 'react';
import { api } from '../lib/api';

const categories = {
  name: 'Inappropriate display name',
  abuse: 'Harassment or abusive behavior',
  disruption: 'Cheating or disruptive behavior',
  other: 'Other',
};

export function PlayerSafety({ targetId, contextId }: { targetId: string; contextId: string }) {
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(action: 'reports' | 'blocks') {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await api(`/safety/${action}`, 'POST', {
        contextKind: 'match',
        contextId,
        targetId,
        ...(action === 'reports' ? { category } : {}),
      });
      setMessage(
        action === 'reports'
          ? 'Report received.'
          : 'Player blocked. Your side of any active challenges together is closed.',
      );
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="player-safety">
      <summary>Player safety</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit('reports');
        }}
      >
        <label>
          Report Player
          <select required value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">Choose a reason</option>
            {Object.entries(categories).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={busy || !category}>
          Submit report
        </button>
      </form>
      <button
        disabled={busy}
        onClick={() => {
          if (window.confirm('Block this player and leave any active challenges with them?'))
            void submit('blocks');
        }}
      >
        Block Player
      </button>
      {message && <p role="status">{message}</p>}
    </details>
  );
}

export function BlockedPlayers() {
  const [players, setPlayers] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function load() {
    setBusy(true);
    setMessage('');
    try {
      setPlayers(await api('/safety/blocks'));
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="player-safety"
      onToggle={(event) => {
        if (event.currentTarget.open) void load();
      }}
    >
      <summary>Blocked Players</summary>
      {busy ? (
        <p>Loading blocked players…</p>
      ) : players.length ? (
        <ul>
          {players.map((player) => (
            <li key={player.id}>
              {player.name}{' '}
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api(`/safety/blocks/${player.id}`, 'DELETE');
                    await load();
                  } catch (error) {
                    setMessage((error as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Unblock
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>No blocked players.</p>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
