import { h } from './dom.js';

/**
 * How far something long is, in one bar with the step and what is counted above it: an import, or a galaxy that comes
 * to this device. A step without a measure has light running along the bar while it lasts. `status` is the paragraph
 * that names the step.
 */
export function progressBar(status) {
  const count = h('span', { class: 'vault-count', 'aria-hidden': 'true' });
  const fill = h('span', { class: 'vault-fill' });
  const bar = h('div', { class: 'vault-bar', role: 'progressbar', 'aria-labelledby': status.id, 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill);
  const element = h('div', { class: 'vault-progress' }, h('div', { class: 'vault-progress-head' }, status, count), bar);
  let shown = null;
  let frame = 0;
  // At most once a frame, however often a step reports.
  const paint = () => {
    frame = 0;
    const { share, counted, isWorking } = shown;
    fill.style.transform = `scaleX(${share})`;
    count.textContent = counted;
    bar.classList.toggle('working', isWorking);
    if (isWorking) {
      bar.removeAttribute('aria-valuenow');
      bar.setAttribute('aria-valuetext', status.textContent);
    } else {
      bar.setAttribute('aria-valuenow', String(Math.round(share * 100)));
      bar.setAttribute('aria-valuetext', counted || `${Math.round(share * 100)}%`);
    }
  };
  return {
    element,
    /** Shows a step: its name, how far the whole import is (0 to 1), and what has been counted so far. */
    show(step, share, counted = '', isWorking = false) {
      // The name changes only between steps, so that a screen reader hears each step once.
      if (status.textContent !== step) status.textContent = step;
      shown = { share, counted, isWorking };
      element.classList.add('busy');
      frame ||= requestAnimationFrame(paint);
    },
    hide() {
      cancelAnimationFrame(frame);
      frame = 0;
      element.classList.remove('busy');
      bar.classList.remove('working');
      fill.style.transform = 'scaleX(0)';
      count.textContent = '';
    },
  };
}
