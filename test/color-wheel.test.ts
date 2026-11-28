import assert from "assert";
import { GRAY_BAND_HALF_ANGLE, WHEEL_DEADZONE, wheelColor, wheelOffset, wheelStickAt, wheelStickFor } from "../src/client/core/color-wheel.js";

const at = (angle: number, distance: number) => wheelColor(Math.sin(angle) * distance, -Math.cos(angle) * distance);
const channels = (c: number) => [c >> 16, (c >> 8) & 0xff, c & 0xff];

describe("color wheel", () => {
  it("is white at rest and anywhere in the deadzone", () => {
    assert.strictEqual(wheelColor(0, 0), 0xffffff);
    assert.strictEqual(at(1, WHEEL_DEADZONE * 0.99), 0xffffff);
    assert.strictEqual(at(4, WHEEL_DEADZONE * 0.99), 0xffffff);
  });

  it("is black at the edge, the pure hue halfway out", () => {
    assert.strictEqual(at(2, 1), 0x000000);
    assert.strictEqual(wheelColor(3, 4), 0x000000, "clamped beyond the edge");
    const half = WHEEL_DEADZONE + (1 - WHEEL_DEADZONE) / 2;
    const [r, g, b] = channels(at(GRAY_BAND_HALF_ANGLE + 0.001, half));
    assert.ok(r === 255 && g < 3 && b === 0, "red right after the gray band");
    assert.strictEqual(at(Math.PI, half), 0x00ffff, "cyan straight down");
  });

  it("is a gray band straight up", () => {
    for (const d of [0.4, 0.6, 0.8]) {
      const [r, g, b] = channels(at(0, d));
      assert.ok(r === g && g === b, `gray at ${d}`);
      const [r2, g2, b2] = channels(at(-GRAY_BAND_HALF_ANGLE * 0.9, d));
      assert.ok(r2 === g2 && g2 === b2, `gray left of up at ${d}`);
    }
    const [r, g, b] = channels(at(-GRAY_BAND_HALF_ANGLE - 0.001, WHEEL_DEADZONE + (1 - WHEEL_DEADZONE) / 2));
    assert.ok(r === 255 && g === 0 && b < 3, "red just left of the band too (hue wraps)");
  });

  it("draws each stick position where its color is", () => {
    for (const [x, y] of [[0.5, 0.1], [-0.3, -0.7], [0, 1], [0.21, 0]]) {
      const offset = wheelOffset(x, y, 46, 100);
      const stick = wheelStickAt(offset.x, offset.y, 46, 100);
      assert.ok(Math.abs(stick.x - x) < 1e-9 && Math.abs(stick.y - y) < 1e-9);
    }
    assert.strictEqual(wheelOffset(0.1, 0, 46, 100), undefined, "deadzone: no marker");
  });

  it("finds the stick position of a color: exact for wheel colors, nearest for others", () => {
    for (const [x, y] of [[0.5, 0.1], [-0.3, -0.7], [0, 0.9], [0.6, 0.6], [0, -0.5]]) {
      const color = wheelColor(x, y);
      const stick = wheelStickFor(color);
      assert.strictEqual(wheelColor(stick.x, stick.y), color, `${x}, ${y}`);
    }
    const white = wheelStickFor(0xffffff);
    assert.ok(Math.hypot(white.x, white.y) <= WHEEL_DEADZONE + 1e-9, "white: the center");
    const stick = wheelStickFor(0xd94c4c);
    const [r, g, b] = channels(wheelColor(stick.x, stick.y));
    assert.ok(r > 200 && g < 90 && b < 90, "a muted red lands on red");
  });
});
