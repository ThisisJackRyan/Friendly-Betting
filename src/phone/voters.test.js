import { viewerNameIndex, votersByOption } from './voters';

test('a vote name with a blocked word counts as unnamed, and never as the viewer’s own name', () => {
  const bet = {
    votes: [
      { voterId: 'a', name: 'Sam', optionId: 'x' },
      { voterId: 'b', name: 'p0rn king', optionId: 'x' },
      { voterId: 'c', name: 'Riley', optionId: 'x' },
    ],
  };
  expect(votersByOption(bet)).toEqual({ x: { names: ['Sam', 'Riley'], unnamed: 1 } });
  expect(viewerNameIndex(bet, 'x', 'c')).toBe(1);
  expect(viewerNameIndex(bet, 'x', 'b')).toBe(-1);
});
