import { readFileSync } from 'node:fs';
export function readIcons(root) {
  // Keep the phone's icon download small.
  const icons = new Set(
    (
      'store monitor arrow-right eye eye-off shield-check arrow-left log-out x building-2 ' +
      'layout-grid chart-no-axes-combined gamepad-2 images users settings-2 circle-user-round target circle-play ' +
      'circle-pause circle-check unplug sliders-horizontal monitor-off lock-keyhole play pause square link-2 ' +
      'megaphone layers circle-help info languages history timer image video radio arrow-up arrow-down trash-2 ' +
      'plus pencil image-plus user-plus key-round refresh-cw'
    ).split(' ')
  );
  const sprite = readFileSync(root + 'node_modules/lucide-static/sprite.svg', 'utf8').replace(
    /<symbol id="([^"]+)"[\s\S]*?<\/symbol>/g,
    (full, id) => (icons.has(id) ? full : '')
  );
  return sprite.replace(/^[ \t]*\r?\n/gm, '');
}
