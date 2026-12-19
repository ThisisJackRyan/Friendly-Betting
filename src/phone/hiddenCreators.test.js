import { hideCreator, hiddenCreators, isHiddenCreator, resetHiddenForTest, unhideCreator, watchHidden } from './hiddenCreators';

beforeEach(() => {
  localStorage.clear();
  resetHiddenForTest();
});

test('hides and shows a creator, kept on this device', () => {
  expect(isHiddenCreator('u1')).toBe(false);
  hideCreator('u1');
  expect(isHiddenCreator('u1')).toBe(true);
  expect(JSON.parse(localStorage.getItem('fb.hidden.v1'))).toEqual(['u1']);
  resetHiddenForTest();
  expect(isHiddenCreator('u1')).toBe(true);
  unhideCreator('u1');
  expect(isHiddenCreator('u1')).toBe(false);
  expect(hiddenCreators()).toEqual([]);
});

test('ignores blanks, repeats and a bad stored value', () => {
  hideCreator('');
  hideCreator('u1');
  hideCreator('u1');
  expect(hiddenCreators()).toEqual(['u1']);
  expect(isHiddenCreator('')).toBe(false);
  localStorage.setItem('fb.hidden.v1', '{"oops":1}');
  resetHiddenForTest();
  expect(hiddenCreators()).toEqual([]);
});

test('tells watchers about every change', () => {
  const onChange = jest.fn();
  const stop = watchHidden(onChange);
  hideCreator('u1');
  unhideCreator('u1');
  expect(onChange).toHaveBeenCalledTimes(2);
  stop();
  hideCreator('u2');
  expect(onChange).toHaveBeenCalledTimes(2);
});
