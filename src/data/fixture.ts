import { type Actor, type Movie, type Role, replaceDirectory, writeActors, writeMovies, writeRoles } from './csv.ts';

/*
 * A small hand-picked graph of real movies with known answers. Typed in by hand, because IMDb's
 * license rules out committing its data. Casts are partial, so distances only hold within this
 * graph. IDs are made up, and longer than IMDb's so the two can't collide.
 *
 * Shape: two routes from Keanu Reeves to Kevin Bacon, one shorter than the other, a big ensemble
 * movie hanging off Bacon, a long tail out to Michael Keaton, and an island nobody else can reach.
 */
const people: [name: string, birthYear?: number][] = [
  ['Keanu Reeves', 1964],
  ['Laurence Fishburne', 1961],
  ['Kevin Bacon', 1958],
  ['Sandra Bullock', 1964],
  ['George Clooney', 1961],
  ['Brad Pitt', 1963],
  ['John Turturro', 1957],
  ['Renée Zellweger', 1969],
  ['Jamie Lee Curtis', 1958],
  ['Michelle Yeoh', 1962],
  ['Ke Huy Quan', 1970],
  ['Stephanie Hsu', 1990],
  ['James Hong', 1929],
  ['Jenny Slate', 1982],
  ['Harry Shum Jr.', 1982],
  ['Tallie Medel'],
  ['Awkwafina', 1988],
  ['Karen Gillan', 1987],
  ['Dwayne Johnson', 1972],
  ['Brendan Fraser', 1968],
  ['Michael Keaton', 1951],
  ['"Weird Al" Yankovic', 1959],
  ['Michael Richards', 1949],
  ['Daniel Radcliffe', 1989],
];

const casts: [title: string, year: number | undefined, cast: string[]][] = [
  // The short way from Keanu to Bacon
  ['The Matrix', 1999, ['Keanu Reeves', 'Laurence Fishburne']],
  ['Mystic River', 2003, ['Laurence Fishburne', 'Kevin Bacon']],
  // The long way
  ['Speed', 1994, ['Keanu Reeves', 'Sandra Bullock']],
  ['Gravity', 2013, ['Sandra Bullock', 'George Clooney']],
  ["Ocean's Eleven", 2001, ['George Clooney', 'Brad Pitt']],
  ['Sleepers', 1996, ['Brad Pitt', 'Kevin Bacon']],
  // Dead ends
  ['O Brother, Where Art Thou?', 2000, ['George Clooney', 'John Turturro']],
  ['Leatherheads', 2008, ['George Clooney', 'Renée Zellweger']],
  // The big ensemble, and the tail behind it
  ['Queens Logic', 1991, ['Kevin Bacon', 'Jamie Lee Curtis']],
  [
    'Everything Everywhere All at Once',
    2022,
    [
      'Michelle Yeoh', 'Ke Huy Quan', 'Stephanie Hsu', 'Jamie Lee Curtis', 'James Hong',
      'Jenny Slate', 'Harry Shum Jr.', 'Tallie Medel',
    ],
  ],
  ['Crazy Rich Asians', 2018, ['Michelle Yeoh', 'Harry Shum Jr.', 'Awkwafina']],
  ['Jumanji: The Next Level', 2019, ['Awkwafina', 'Karen Gillan', 'Dwayne Johnson']],
  ['The Mummy Returns', 2001, ['Dwayne Johnson', 'Brendan Fraser']],
  ['Batgirl', undefined, ['Brendan Fraser', 'Michael Keaton']], // filmed, but never released
  // The island
  ['UHF', 1989, ['"Weird Al" Yankovic', 'Michael Richards']],
  ['Weird: The Al Yankovic Story', 2022, ['"Weird Al" Yankovic', 'Daniel Radcliffe']],
];

const actorId = (index: number) => `nm${99900001 + index}`;
const movieId = (index: number) => `tt${99900001 + index}`;
const idByName = new Map(people.map(([name], index) => [name, actorId(index)]));

/** Looks up a fixture actor's ID by full name. */
export function idOf(name: string) {
  const id = idByName.get(name);
  if (!id) throw new Error(`No fixture actor called ${name}`);
  return id;
}

export const actors: Actor[] = people.map(([name, birthYear]) => ({ id: idOf(name), name, birthYear }));

export const movies: Movie[] = casts.map(([title, year], index) => ({ id: movieId(index), title, year }));

export const roles: Role[] = casts.flatMap(([, , cast], index) =>
  cast.map((name) => ({ actorId: idOf(name), movieId: movieId(index) })),
);

/** Shortest distance in movies between two actors, or null when there is no path. */
export const expectedDegrees: [from: string, to: string, degrees: number | null][] = [
  ['Keanu Reeves', 'Keanu Reeves', 0],
  ['Keanu Reeves', 'Laurence Fishburne', 1],
  ['Keanu Reeves', 'Kevin Bacon', 2], // 4 by way of Speed
  ['Keanu Reeves', 'Brad Pitt', 3],
  ['Keanu Reeves', 'Michelle Yeoh', 4],
  ['Ke Huy Quan', 'Jenny Slate', 1],
  ['Ke Huy Quan', 'Kevin Bacon', 2],
  ['Michael Keaton', 'Kevin Bacon', 6],
  ['Michael Keaton', 'Keanu Reeves', 8],
  ['Michael Richards', 'Daniel Radcliffe', 2],
  ['Keanu Reeves', '"Weird Al" Yankovic', null],
];

export const writeFixture = (outDir: string) =>
  replaceDirectory(outDir, async (dir) => ({
    movies: await writeMovies(dir, movies),
    actors: await writeActors(dir, actors),
    roles: await writeRoles(dir, roles),
  }));
