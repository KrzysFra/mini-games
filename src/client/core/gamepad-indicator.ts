import { Core, type Game } from 'phaser';
import { padIndexOfSlot } from '@core/local-players';
import { MAX_LOCAL_PLAYERS } from '@shared/local-players';
import { currentRoom } from '@core/session';
import { DPAD, PAD } from '@core/pad-glyphs';
import { FONT_FAMILY } from '@core/ui';

const ICON_URL = 'assets/game-controller-outline.svg';
const NO_GAMEPAD_MESSAGE = `These games require gamepads. Connect a Gamepad and press ${PAD.A}`;

/** Pads in a controller slot: connected, and A pressed on them (`core/local-players.ts`). */
const slottedPadCount = (): number =>
  Array.from({ length: MAX_LOCAL_PLAYERS }, (_, slot) => padIndexOfSlot(slot)).filter(index => index !== null).length;

/** Whether one of our players in the current room has no pad in its controller slot (it gets no input). */
const ourPlayerWithoutPad = (): boolean => {
  const players = (currentRoom?.state as { players?: Map<string, { owner: string, slot: number; }>; } | undefined)?.players;
  if (!players || !currentRoom) return false;
  for (const player of players.values()) {
    if (player.owner === currentRoom.sessionId && padIndexOfSlot(player.slot) === null) return true;
  }
  return false;
};

/** Why gamepads can't be read here, if they can't. */
const gamepadProblem = (): string | undefined =>
  !window.isSecureContext ? 'Gamepads need localhost or https'
    : typeof navigator.getGamepads !== 'function' ? 'Gamepads not supported'
      : undefined;

/**
 * A box in the top left corner of the game, on every scene: a controller icon and how many
 * controllers are in a controller slot (connected and A pressed). With none, an overlay over the
 * whole game asks for one. HTML in the game's DOM container (game coordinates, scaled with the
 * canvas), so no scene has to draw it; removed with the game.
 */
export const attachGamepadIndicator = (game: Game) => {
  game.events.once(Core.Events.READY, () => {
    const container = game.domContainer;
    if (!container) return;

    const box = document.createElement('div');
    Object.assign(box.style, {
      position: 'absolute', left: '24px', top: '20px',
      display: 'flex', alignItems: 'center', gap: '14px',
      padding: '8px 18px 8px 14px',
      background: '#262b2d', border: '3px solid #000000', borderRadius: '12px',
      color: '#ffffff', font: `32px ${FONT_FAMILY}`, lineHeight: '1',
      pointerEvents: 'none', userSelect: 'none', zIndex: '9',
    } satisfies Partial<CSSStyleDeclaration>);

    // The SVG is drawn in black: use it as a mask over the text color instead
    const icon = document.createElement('span');
    const mask = `url(${ICON_URL}) center / contain no-repeat`;
    Object.assign(icon.style, {
      display: 'block', width: '56px', height: '56px', background: 'currentColor',
      mask, webkitMask: mask,
    });

    const count = document.createElement('span');

    // Y on any pad opens the controller setup screen (`scenes/ControllerButtonIndicator.ts`)
    const yButton = document.createElement('span');
    yButton.textContent = PAD.Y;
    Object.assign(yButton.style, { font: `56px ${FONT_FAMILY}`, color: '#c8c8c8', marginLeft: '6px' });

    box.className = 'gamepad-indicator';
    box.append(icon, count, yButton);

    // No pad in a slot: cover the whole game (blocking clicks) until one is, the box stays on top
    const overlay = document.createElement('div');
    Object.assign(overlay.style, {
      position: 'absolute', left: '0', top: '0', width: '100%', height: '100%',
      display: 'none', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '28px',
      background: 'rgba(0, 0, 0, 0.8)', color: '#ffffff', font: `bold 56px ${FONT_FAMILY}`, textAlign: 'center',
      padding: '0 160px', boxSizing: 'border-box', pointerEvents: 'auto', userSelect: 'none', zIndex: '10',
    } satisfies Partial<CSSStyleDeclaration>);
    const message = document.createElement('div');
    message.textContent = NO_GAMEPAD_MESSAGE;
    const detail = document.createElement('div');
    Object.assign(detail.style, { font: `32px ${FONT_FAMILY}`, color: '#d9776c' });
    overlay.append(message, detail);
    container.append(overlay, box);
    const remove = () => {
      overlay.remove();
      box.remove();
    };

    const problem = gamepadProblem();
    if (problem) {
      count.textContent = '–';
      box.title = problem;
      box.style.opacity = '0.5';
      detail.textContent = problem;
      overlay.style.display = 'flex';
      game.events.once(Core.Events.DESTROY, remove);
      return;
    }

    let shown = '';
    const update = () => {
      const n = slottedPadCount();
      // One of our players has no pad: "!" in red
      const missing = ourPlayerWithoutPad();
      const key = `${n}${missing}`;
      if (key === shown) return;
      shown = key;
      count.textContent = missing ? `${n} !` : String(n);
      count.style.color = missing ? '#d9776c' : '';
      overlay.style.display = n === 0 ? 'flex' : 'none';
    };
    update();

    // Slots change on A presses, which have no event: check every step (cheap, renders only changes)
    const onStep = () => update();
    game.events.on(Core.Events.STEP, onStep);

    // Switching games (Ctrl+←/→) destroys this game; the next one attaches its own box
    game.events.once(Core.Events.DESTROY, () => {
      game.events.off(Core.Events.STEP, onStep);
      remove();
    });
  });
};
