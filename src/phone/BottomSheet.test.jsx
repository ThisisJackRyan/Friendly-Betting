import { act, fireEvent, render, screen } from '@testing-library/react';
import BottomSheet from './BottomSheet';

// Web Animations by hand: every slide is recorded and ends when told to.
let slides;
const running = () => slides.filter((slide) => !slide.ended);
const finish = () => act(() => {
  running().forEach((slide) => {
    slide.ended = true;
    slide.onfinish?.();
  });
});
const kind = (slide) => {
  const name = slide.node.className === 'sheet' ? 'sheet' : 'scrim';
  return `${name} ${slide.options.fill === 'forwards' ? 'out' : 'in'}`;
};

beforeEach(() => {
  slides = [];
  Element.prototype.animate = function animate(frames, options) {
    const slide = { node: this, frames, options, ended: false, onfinish: null };
    slide.cancel = () => { slide.ended = true; };
    slides.push(slide);
    return slide;
  };
});
afterEach(() => {
  delete Element.prototype.animate;
});

const TITLES = { rows: 'Menu', editor: 'Close time', stop: 'Stop', callOff: 'Call off', settle: 'Who won?' };
const Sheet = ({ step, holding, onClose = () => {} }) => (
  <BottomSheet open={Boolean(step)} step={step} holding={holding} title={TITLES[step] || ''} onClose={onClose}>
    <button type="button">{`${step} button`}</button>
  </BottomSheet>
);
const title = () => document.querySelector('.sheet-title')?.textContent;
const opened = (step = 'rows') => {
  const view = render(<Sheet step={step} />);
  finish();
  slides = [];
  return view;
};

describe('BottomSheet', () => {
  test('opens and closes with the scrim, and is gone after', () => {
    const { rerender } = render(<Sheet step="rows" />);
    expect(slides.map(kind).sort()).toEqual(['scrim in', 'sheet in']);
    finish();
    slides = [];
    rerender(<Sheet step="" />);
    expect(slides.map(kind).sort()).toEqual(['scrim out', 'sheet out']);
    // The scrim clears from where it is, not from nothing.
    expect(slides.find((slide) => kind(slide) === 'scrim out').frames[0].opacity).not.toBe(0);
    expect(title()).toBe('Menu');
    finish();
    expect(document.querySelector('.sheet-layer')).toBeNull();
  });

  test.each([
    ['rows', 'editor'], ['rows', 'stop'], ['rows', 'callOff'], ['rows', 'settle'], ['editor', 'rows'],
  ])('%s to %s: the old sheet slides out, the next slides in, the scrim holds', (from, to) => {
    const { rerender } = opened(from);
    rerender(<Sheet step={to} />);
    expect(slides.map(kind)).toEqual(['sheet out']);
    // The old content leaves whole, and takes no taps on the way.
    expect(title()).toBe(TITLES[from]);
    expect(document.querySelector('.sheet')).toHaveAttribute('inert');
    finish();
    expect(slides.map(kind)).toEqual(['sheet out', 'sheet in']);
    expect(title()).toBe(TITLES[to]);
    expect(document.querySelector('.sheet')).not.toHaveAttribute('inert');
    expect(document.querySelector('.sheet')).toHaveFocus();
    // Same timing every time.
    expect(slides.map((slide) => slide.options.duration)).toEqual([240, 400]);
  });

  test('holding keeps the scrim still with the sheet away, then the next step slides in', () => {
    const { rerender } = opened();
    rerender(<Sheet step="" holding />);
    finish();
    expect(slides.map(kind)).toEqual(['sheet out']);
    expect(screen.getByTestId('sheet-scrim')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<Sheet step="settle" holding />);
    rerender(<Sheet step="settle" />);
    expect(slides.map(kind)).toEqual(['sheet out', 'sheet in']);
    expect(title()).toBe('Who won?');
  });

  test('holding that ends with no step lets the scrim go', () => {
    const { rerender } = opened();
    rerender(<Sheet step="" holding />);
    finish();
    rerender(<Sheet step="" />);
    expect(slides.map(kind)).toEqual(['sheet out', 'scrim out']);
    finish();
    expect(document.querySelector('.sheet-layer')).toBeNull();
  });

  test('a double tap on a row that falls through to the scrim does not close it', () => {
    jest.useFakeTimers();
    try {
      const onClose = jest.fn();
      const { rerender } = render(<Sheet step="rows" onClose={onClose} />);
      finish();
      rerender(<Sheet step="editor" onClose={onClose} />);
      fireEvent.click(screen.getByTestId('sheet-scrim'));
      finish();
      fireEvent.click(screen.getByTestId('sheet-scrim'));
      expect(onClose).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(500));
      fireEvent.click(screen.getByTestId('sheet-scrim'));
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('a close in the middle of a step change goes all the way', () => {
    const { rerender } = opened();
    rerender(<Sheet step="editor" />);
    rerender(<Sheet step="" />);
    finish();
    expect(document.querySelector('.sheet-layer')).toBeNull();
  });

  test('opened again while closing, it comes back', () => {
    const { rerender } = opened();
    rerender(<Sheet step="" />);
    rerender(<Sheet step="rows" />);
    finish();
    expect(title()).toBe('Menu');
    expect(screen.getByRole('dialog')).not.toHaveAttribute('inert');
  });
});
