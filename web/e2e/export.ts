// An invented BG Stats export. The figures of Home are counted from it.
const stamp = "2026-01-01 12:00:00";
const uuid = (kind: string, number: number) => `${kind}-0000-4000-8000-00000000000${number}`;

const games = [1, 2, 3].map((id) => ({
  id,
  uuid: uuid("a1a1a1a1", id),
  name: `Example Game ${id}`,
  highestWins: true,
  cooperative: false,
  noPoints: false,
  modificationDate: stamp,
}));

const players = ["Player One", "Player Two", "Player Three"].map((name, index) => ({
  id: index + 1,
  uuid: uuid("b2b2b2b2", index + 1),
  name,
  isAnonymous: false,
}));

const locations = ["Place One", "Place Two"].map((name, index) => ({
  id: index + 1,
  uuid: uuid("c3c3c3c3", index + 1),
  name,
}));

const plays = [1, 2, 3, 4, 5].map((number) => ({
  uuid: uuid("d4d4d4d4", number),
  gameRefId: ((number - 1) % 3) + 1,
  locationRefId: (number % 2) + 1,
  playDate: `2026-03-0${number} 19:00:00`,
  entryDate: `2026-03-0${number} 20:00:00`,
  playerScores: [
    { playerRefId: 1, score: "10+5", winner: true },
    { playerRefId: ((number - 1) % 2) + 2, score: "9", winner: false },
  ],
}));

export const invented = {
  games,
  players,
  locations,
  plays,
  userInfo: { meRefId: 1 },
};

export const firstPlayer = players[0]!.uuid;

export const figures = [plays.length, games.length, players.length, locations.length];
