export interface User {
  id: string;
  username: string;
  display_name: string;
  is_admin: boolean;
  version: number;
}

export interface Overview {
  plays: number;
  games: number;
  players: number;
  places: number;
  last_played_on: string | null;
  version: string;
}
