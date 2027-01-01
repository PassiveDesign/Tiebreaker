// An invented export with a sheet that has every layout feature: tests/exports.py full_sheet().
export const fullSheet = {
  "tags": [],
  "groups": [],
  "players": [
    {
      "id": 1,
      "uuid": "bbbbbbbb-0000-4000-8000-000000000001",
      "name": "Player One",
      "isAnonymous": false,
      "modificationDate": "2021-01-01 12:00:00"
    },
    {
      "id": 2,
      "uuid": "bbbbbbbb-0000-4000-8000-000000000002",
      "name": "Player Two",
      "isAnonymous": false,
      "modificationDate": "2021-01-01 12:00:00"
    },
    {
      "id": 3,
      "uuid": "bbbbbbbb-0000-4000-8000-000000000003",
      "name": "Player Three",
      "isAnonymous": false,
      "modificationDate": "2021-01-01 12:00:00"
    }
  ],
  "locations": [
    {
      "id": 1,
      "uuid": "cccccccc-0000-4000-8000-000000000001",
      "name": "Place One",
      "modificationDate": "2021-01-01 12:00:00"
    }
  ],
  "games": [
    {
      "id": 71,
      "uuid": "aaaaaaaa-0000-4000-8000-000000000071",
      "name": "Sheet Game",
      "bggId": 171,
      "bggName": "Sheet Game",
      "bggYear": 2071,
      "cooperative": false,
      "highestWins": true,
      "noPoints": false,
      "usesTeams": false,
      "isBaseGame": 1,
      "isExpansion": 0,
      "minPlayerCount": 2,
      "maxPlayerCount": 4,
      "minPlayTime": 20,
      "maxPlayTime": 40,
      "copies": [],
      "modificationDate": "2021-01-01 12:00:00"
    },
    {
      "id": 72,
      "uuid": "aaaaaaaa-0000-4000-8000-000000000072",
      "name": "Sheet Expansion",
      "bggId": 702,
      "bggName": "Sheet Expansion",
      "bggYear": 2072,
      "cooperative": false,
      "highestWins": true,
      "noPoints": false,
      "usesTeams": false,
      "isBaseGame": 0,
      "isExpansion": 1,
      "minPlayerCount": 2,
      "maxPlayerCount": 4,
      "minPlayTime": 20,
      "maxPlayTime": 40,
      "copies": [],
      "modificationDate": "2021-01-01 12:00:00"
    }
  ],
  "plays": [
    {
      "uuid": "dddddddd-0000-4000-8000-000000000301",
      "gameRefId": 71,
      "locationRefId": 1,
      "playDate": "2020-04-01 19:00:00",
      "entryDate": "2020-04-01 20:00:00",
      "modificationDate": "2021-01-01 12:00:00",
      "durationMin": 45,
      "rounds": 0,
      "ignored": false,
      "manualWinner": false,
      "usesTeams": false,
      "scoringSetting": 0,
      "bggId": 1301,
      "expansionPlays": [
        {
          "gameRefId": 72,
          "bggId": 0
        }
      ],
      "playerScores": [
        {
          "playerRefId": 1,
          "score": "31",
          "winner": true,
          "newPlayer": false,
          "startPlayer": false,
          "rank": 0,
          "seatOrder": 0
        },
        {
          "playerRefId": 2,
          "score": "30",
          "winner": false,
          "newPlayer": false,
          "startPlayer": false,
          "rank": 0,
          "seatOrder": 0
        },
        {
          "playerRefId": 3,
          "score": "0",
          "winner": false,
          "newPlayer": false,
          "startPlayer": false,
          "rank": 0,
          "seatOrder": 0
        }
      ],
      "scoresheet": "{\"bggId\": 101, \"version\": 1, \"langCode\": \"de\", \"scoreType\": \"bestTotalWins\", \"groups\": [{\"templateId\": 40, \"maxRepeat\": -1, \"repetition\": 0, \"hasSubTotal\": true, \"hideSingleGroupLabel\": false, \"isExtra\": false, \"rows\": [{\"templateId\": 41, \"label\": \"Line One\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"10+5\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"20\", \"bbbbbbbb-0000-4000-8000-000000000003\": \"0\"}, \"label-de\": \"Line One (de)\", \"color\": \"#1b7f4d\", \"textColor\": \"#ffffff\"}, {\"templateId\": 42, \"label\": \"Line Two\", \"repetition\": 0, \"repeatable\": false, \"negative\": true, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"4\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"-2\"}, \"label-de\": \"Line Two (de)\", \"color\": \"aa3311\"}, {\"templateId\": 43, \"label\": \"Line Three\", \"repetition\": 0, \"repeatable\": true, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"1\"}, \"label-de\": \"Line Three (de)\", \"color\": \"#12345\"}, {\"templateId\": 43, \"label\": \"Line Three\", \"repetition\": 1, \"repeatable\": true, \"negative\": false, \"isExtra\": false, \"scores\": {}, \"label-de\": \"Line Three (de)\", \"color\": \"#12345\"}, {\"templateId\": 44, \"label\": \"Line Extra\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": true, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000002\": \"1\"}, \"label-de\": \"Line Extra (de)\"}, {\"templateId\": 45, \"label\": \"Line Expansion\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"2\"}, \"label-de\": \"Line Expansion (de)\", \"showWithExpansions\": [702]}, {\"templateId\": 46, \"label\": \"Line Crowd\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"1\"}, \"label-de\": \"Line Crowd (de)\", \"minPlayerCount\": 3}, {\"templateId\": 47, \"label\": \"Line Pair\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {}, \"label-de\": \"Line Pair (de)\", \"maxPlayerCount\": 2}, {\"templateId\": 48, \"label\": \"Line Tick\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"3\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"3\"}, \"label-de\": \"Line Tick (de)\", \"type\": \"checkbox\", \"value\": \"3\"}, {\"templateId\": 49, \"label\": \"Line Choice\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000002\": \"5\"}, \"label-de\": \"Line Choice (de)\", \"type\": \"radio\", \"value\": \"5\"}], \"label\": \"Group\"}], \"rounds\": [{\"templateId\": 51, \"maxRepeat\": -1, \"repetition\": 0, \"hasSubTotal\": true, \"hideSingleGroupLabel\": false, \"isExtra\": true, \"rows\": [{\"templateId\": 52, \"label\": \"{row}.\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"6\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"1\"}, \"label-de\": \"{row}. (de)\"}]}, {\"templateId\": 51, \"maxRepeat\": -1, \"repetition\": 1, \"hasSubTotal\": true, \"hideSingleGroupLabel\": false, \"isExtra\": true, \"rows\": [{\"templateId\": 52, \"label\": \"{row}.\", \"repetition\": 1, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"7\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"2\"}, \"label-de\": \"{row}. (de)\"}]}, {\"templateId\": 51, \"maxRepeat\": -1, \"repetition\": 2, \"hasSubTotal\": true, \"hideSingleGroupLabel\": false, \"isExtra\": true, \"rows\": [{\"templateId\": 52, \"label\": \"{row}.\", \"repetition\": 2, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {}, \"label-de\": \"{row}. (de)\"}]}]}"
    },
    {
      "uuid": "dddddddd-0000-4000-8000-000000000302",
      "gameRefId": 71,
      "locationRefId": 1,
      "playDate": "2020-04-02 19:00:00",
      "entryDate": "2020-04-02 20:00:00",
      "modificationDate": "2021-01-01 12:00:00",
      "durationMin": 45,
      "rounds": 0,
      "ignored": false,
      "manualWinner": false,
      "usesTeams": false,
      "scoringSetting": 0,
      "bggId": 1302,
      "expansionPlays": [],
      "playerScores": [
        {
          "playerRefId": 1,
          "score": "29",
          "winner": false,
          "newPlayer": false,
          "startPlayer": false,
          "rank": 0,
          "seatOrder": 0
        },
        {
          "playerRefId": 2,
          "score": "30",
          "winner": true,
          "newPlayer": false,
          "startPlayer": false,
          "rank": 0,
          "seatOrder": 0
        }
      ],
      "scoresheet": "{\"bggId\": 101, \"version\": 1, \"langCode\": \"de\", \"scoreType\": \"bestTotalWins\", \"groups\": [{\"templateId\": 40, \"maxRepeat\": -1, \"repetition\": 0, \"hasSubTotal\": true, \"hideSingleGroupLabel\": false, \"isExtra\": false, \"rows\": [{\"templateId\": 41, \"label\": \"Line One\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"10+5\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"20\", \"ffffffff-0000-4000-8000-000000000005\": \"0\"}, \"label-de\": \"Line One (de)\", \"color\": \"#1b7f4d\", \"textColor\": \"#ffffff\"}, {\"templateId\": 42, \"label\": \"Line Two\", \"repetition\": 0, \"repeatable\": false, \"negative\": true, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"4\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"-2\"}, \"label-de\": \"Line Two (de)\", \"color\": \"aa3311\"}, {\"templateId\": 43, \"label\": \"Line Three\", \"repetition\": 0, \"repeatable\": true, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"1\"}, \"label-de\": \"Line Three (de)\", \"color\": \"#12345\"}, {\"templateId\": 43, \"label\": \"Line Three\", \"repetition\": 1, \"repeatable\": true, \"negative\": false, \"isExtra\": false, \"scores\": {}, \"label-de\": \"Line Three (de)\", \"color\": \"#12345\"}, {\"templateId\": 44, \"label\": \"Line Extra\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": true, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000002\": \"1\"}, \"label-de\": \"Line Extra (de)\"}, {\"templateId\": 45, \"label\": \"Line Expansion\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {}, \"label-de\": \"Line Expansion (de)\", \"showWithExpansions\": [702]}, {\"templateId\": 46, \"label\": \"Line Crowd\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {}, \"label-de\": \"Line Crowd (de)\", \"minPlayerCount\": 3}, {\"templateId\": 47, \"label\": \"Line Pair\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"1\"}, \"label-de\": \"Line Pair (de)\", \"maxPlayerCount\": 2}, {\"templateId\": 48, \"label\": \"Line Tick\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"3\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"3\"}, \"label-de\": \"Line Tick (de)\", \"type\": \"checkbox\", \"value\": \"3\"}, {\"templateId\": 49, \"label\": \"Line Choice\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000002\": \"5\"}, \"label-de\": \"Line Choice (de)\", \"type\": \"radio\", \"value\": \"5\"}], \"label\": \"Group\"}], \"rounds\": [{\"templateId\": 51, \"maxRepeat\": -1, \"repetition\": 0, \"hasSubTotal\": true, \"hideSingleGroupLabel\": false, \"isExtra\": true, \"rows\": [{\"templateId\": 52, \"label\": \"{row}.\", \"repetition\": 0, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"6\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"1\"}, \"label-de\": \"{row}. (de)\"}]}, {\"templateId\": 51, \"maxRepeat\": -1, \"repetition\": 1, \"hasSubTotal\": true, \"hideSingleGroupLabel\": false, \"isExtra\": true, \"rows\": [{\"templateId\": 52, \"label\": \"{row}.\", \"repetition\": 1, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {\"bbbbbbbb-0000-4000-8000-000000000001\": \"7\", \"bbbbbbbb-0000-4000-8000-000000000002\": \"2\"}, \"label-de\": \"{row}. (de)\"}]}, {\"templateId\": 51, \"maxRepeat\": -1, \"repetition\": 2, \"hasSubTotal\": true, \"hideSingleGroupLabel\": false, \"isExtra\": true, \"rows\": [{\"templateId\": 52, \"label\": \"{row}.\", \"repetition\": 2, \"repeatable\": false, \"negative\": false, \"isExtra\": false, \"scores\": {}, \"label-de\": \"{row}. (de)\"}]}]}"
    }
  ],
  "challenges": [],
  "deletedObjects": [],
  "userInfo": {
    "meRefId": 1,
    "cloudEmail": "person@example.test",
    "bggUsername": "example_user",
    "exportDate": "2027-01-01 09:00:00",
    "appVersion": "v6.21.1 (6210101)"
  }
};
