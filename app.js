/* ── In-memory state (populated by Firebase on load) ── */
let _state = null;

function getState() {
  return _state || getDefaultState();
}

function getDefaultState() {
  return {
    players: [],
    teams: [],
    matches: [],
    rounds: [],
    schedule: null,
    bracketWinners: {},
    currentMonth: getCurrentMonth(),
  };
}

function saveState(state) {
  _state = state;
  if (window._fbDb) {
    window._fbDb
      .collection('caddy_league')
      .doc('state')
      .set(JSON.parse(JSON.stringify(state)))
      .catch(err => console.error('Firestore save error:', err));
  }
}

/* ── Firebase initializer ── */
// Call once per page, passing a callback that re-renders the page.
// The callback is invoked on load and again whenever any browser updates data.
function initFirebase(onUpdate) {
  if (typeof firebase === 'undefined' || typeof FIREBASE_CONFIG === 'undefined') {
    console.error('Firebase SDK or config not loaded.');
    _state = getDefaultState();
    if (onUpdate) onUpdate();
    return;
  }

  let app;
  try { app = firebase.initializeApp(FIREBASE_CONFIG); }
  catch(e) { app = firebase.app(); }

  const db = firebase.firestore();
  window._fbDb = db;

  const docRef = db.collection('caddy_league').doc('state');
  docRef.onSnapshot(
    snapshot => {
      _state = snapshot.exists
        ? { ...getDefaultState(), ...snapshot.data() }
        : getDefaultState();
      if (onUpdate) onUpdate();
    },
    err => {
      console.error('Firestore listener error:', err);
      if (!_state) _state = getDefaultState();
      if (onUpdate) onUpdate();
    }
  );
}

/* ── Helpers ── */
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function getCurrentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonth(monthStr) {
  const [y, m] = monthStr.split('-');
  return new Date(parseInt(y), parseInt(m) - 1, 1)
    .toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ── Players ── */
function addPlayer(name) {
  const state = getState();
  const trimmed = name.trim();
  if (!trimmed) return { error: 'Name cannot be empty.' };
  if (state.players.some(p => p.name.toLowerCase() === trimmed.toLowerCase()))
    return { error: 'A player with that name already exists.' };
  state.players.push({ id: generateId(), name: trimmed });
  saveState(state);
  return { ok: true };
}

function removePlayer(id) {
  const state = getState();
  state.players = state.players.filter(p => p.id !== id);
  state.teams = state.teams
    .map(t => ({ ...t, playerIds: t.playerIds.filter(pid => pid !== id) }))
    .filter(t => t.playerIds.length > 0);
  saveState(state);
}

/* ── Teams ── */
function generateTeams() {
  const state = getState();
  if (state.players.length < 2) return { error: 'Add at least 2 players first.' };
  if (state.players.length % 2 !== 0)
    return { error: 'You need an even number of players to form pairs.' };

  const shuffled = [...state.players].sort(() => Math.random() - 0.5);
  state.teams = [];
  for (let i = 0; i < shuffled.length; i += 2) {
    state.teams.push({
      id: generateId(),
      playerIds: [shuffled[i].id, shuffled[i + 1].id],
      createdMonth: state.currentMonth,
    });
  }
  saveState(state);
  return { ok: true };
}

function getTeams() {
  const state = getState();
  return state.teams.map(t => {
    const players = t.playerIds
      .map(id => state.players.find(p => p.id === id))
      .filter(Boolean);
    return { ...t, players, displayName: players.map(p => p.name).join(' & ') };
  });
}

/* ── Rounds ── */
function recordRound(playerId, holeScores) {
  if (!playerId) return { error: 'Select a player.' };
  const valid = holeScores.filter(s => s !== null && !isNaN(s) && s > 0);
  if (valid.length === 0) return { error: 'Enter at least one hole score.' };

  const strokes = valid.reduce((sum, s) => sum + Number(s), 0);
  const state = getState();
  if (!state.rounds) state.rounds = [];
  state.rounds.push({
    id: generateId(),
    date: new Date().toISOString(),
    month: state.currentMonth,
    playerId,
    holeScores,
    strokes,
  });
  saveState(state);
  return { ok: true };
}

function deleteRound(id) {
  const state = getState();
  state.rounds = (state.rounds || []).filter(r => r.id !== id);
  saveState(state);
}

/* ── Bracket ── */
function setBracketWinner(matchKey, playerId) {
  const state = getState();
  if (!state.bracketWinners) state.bracketWinners = {};
  state.bracketWinners[matchKey] = playerId;
  if (matchKey === 'qf-0' || matchKey === 'qf-1') {
    delete state.bracketWinners['sf-0'];
    delete state.bracketWinners['final'];
  }
  if (matchKey === 'qf-2' || matchKey === 'qf-3') {
    delete state.bracketWinners['sf-1'];
    delete state.bracketWinners['final'];
  }
  if (matchKey === 'sf-0' || matchKey === 'sf-1') {
    delete state.bracketWinners['final'];
  }
  saveState(state);
}

function clearBracketWinners() {
  const state = getState();
  state.bracketWinners = {};
  saveState(state);
}

/* ── Schedule ── */
function generateSchedule() {
  const state = getState();
  if (state.players.length < 2) return { error: 'Need at least 2 players to generate groupings.' };

  const weeks = [];
  for (let w = 0; w < 3; w++) {
    const shuffled = [...state.players].sort(() => Math.random() - 0.5);
    const half = Math.ceil(shuffled.length / 2);
    weeks.push({
      groupA: shuffled.slice(0, half).map(p => p.id),
      groupB: shuffled.slice(half).map(p => p.id),
    });
  }

  state.schedule = { weeks };
  saveState(state);
  return { ok: true };
}

/* ── Leaderboard ── */
function getLeaderboard(month) {
  const state = getState();
  const targetMonth = month || state.currentMonth;
  const rounds = (state.rounds || []).filter(r => r.month === targetMonth);

  return state.players
    .map(p => {
      const playerRounds = rounds.filter(r => r.playerId === p.id);
      const totalStrokes = playerRounds.reduce((sum, r) => sum + Number(r.strokes || 0), 0);
      return { ...p, roundsPlayed: playerRounds.length, totalStrokes };
    })
    .filter(p => p.roundsPlayed > 0)
    .sort((a, b) => a.totalStrokes - b.totalStrokes);
}

/* ── UI helpers ── */
function showAlert(containerId, message, type = 'success') {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = `<div class="alert alert-${type}">${message}</div>`;
  setTimeout(() => { if (el) el.innerHTML = ''; }, 3500);
}

function setActivePage() {
  const page = window.location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.nav-link').forEach(link => {
    if (link.getAttribute('href') === page) link.classList.add('active');
  });
}

document.addEventListener('DOMContentLoaded', setActivePage);
