// The activity log (Phase 25): who changed what in a league, newest first,
// for its owner and admins. This turns an action into one plain line; the
// platform layer (platform.js) adds who did it and saves it.
//
// `facts` is what the league handler knew about the change (handler.js
// about()): the game before and after, or the name of the player, team or
// bracket. Actions not listed here aren't logged: reads, live taps, polls'
// answers, sign-ins, notifications.

const side = (a, b) => [a, b].filter(Boolean).join(' & ');

// "Avery Fox & Blake Hall 11–4 Casey Pike & Drew Moss"
export function gameLine(g) {
  if (!g) return 'a game';
  return side(g.SideA_Player1, g.SideA_Player2) + ' ' + g.ScoreA + '–' + g.ScoreB + ' ' + side(g.SideB_Player1, g.SideB_Player2);
}

const LINES = {
  logGame: (f) => f.game && ['game_logged', 'Logged ' + gameLine(f.game)],
  liveSave: (f) => f.game && ['game_logged', 'Saved the live game ' + gameLine(f.game)],
  editGame: (f) => {
    if (!f.game) return null;
    const before = gameLine(f.before);
    const after = gameLine(f.game);
    return ['game_changed', before === after ? 'Changed the date of ' + after : 'Changed ' + before + ' to ' + after];
  },
  deleteGame: (f) => f.game && ['game_deleted', 'Deleted ' + gameLine(f.game)],
  undoMyGame: (f) => f.game && ['game_deleted', 'Undid ' + gameLine(f.game)],
  addPlayer: (f) => ['player', 'Added ' + f.name],
  archivePlayer: (f) => ['player', 'Archived ' + f.name],
  unarchivePlayer: (f) => ['player', 'Brought back ' + f.name],
  createInvite: (f) => ['invite', 'Made a sign-in link for ' + f.name],
  claimPlayer: (f) => ['member', 'Linked their account to ' + f.name],
  unlinkPlayer: (f) => ['member', 'Unlinked ' + f.name + ' from their account'],
  addTeam: (f) => ['team', 'Made the team ' + f.name],
  updateTeam: (f) => ['team', 'Changed the team ' + f.name],
  removeTeam: (f) => ['team', 'Removed the team ' + f.name],
  createBracket: (f) => ['bracket', 'Started the bracket ' + f.name],
  updateBracket: (f) => (f.finished ? ['bracket', 'Finished the bracket ' + f.name] : null),
  removeBracket: (f) => ['bracket', 'Removed the bracket ' + f.name],
  setLeagueName: (f) => ['settings', 'Renamed the league to ' + f.name],
  setDuprAnchor: (f) => ['settings', f.name ? 'Lined the Pickle Rating up to ' + f.name + ' at ' + f.rating : 'Cleared the Pickle Rating’s anchor'],
  recomputeRatings: () => ['settings', 'Recalculated the ratings'],
};

// { kind, text } for a finished action, or null when it isn't logged.
export function describe(action, facts) {
  const name = action === 'liveTap' && facts && facts.game ? 'liveSave' : action;
  const line = LINES[name] && facts ? LINES[name](facts) : null;
  return line ? { kind: line[0], text: line[1] } : null;
}
