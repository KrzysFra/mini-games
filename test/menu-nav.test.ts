import assert from "assert";
import { navTarget, type NavPoint } from "../src/client/core/nav-target.js";

const at = (x: number, y: number): NavPoint => ({ x, y });

describe("menu navigation (navTarget)", () => {
  it("moves between items 1 unit apart (list indices as positions)", () => {
    const items = [at(0, 0), at(0, 1), at(0, 2)];
    assert.strictEqual(navTarget(items, items[0], 0, 1), items[1]);
    assert.strictEqual(navTarget(items, items[1], 0, 1), items[2]);
    assert.strictEqual(navTarget(items, items[2], 0, -1), items[1]);
    assert.strictEqual(navTarget(items, items[0], 0, -1), undefined, "nothing above the first");
  });

  it("works the same at any scale", () => {
    for (const scale of [0.01, 1, 100, 1920]) {
      const items = [at(0, 0), at(scale, 0), at(0, scale), at(scale, scale)];
      assert.strictEqual(navTarget(items, items[0], 1, 0), items[1], `right at scale ${scale}`);
      assert.strictEqual(navTarget(items, items[0], 0, 1), items[2], `down at scale ${scale}`);
      assert.strictEqual(navTarget(items, items[3], -1, 0), items[2], `left at scale ${scale}`);
      assert.strictEqual(navTarget(items, items[3], 0, -1), items[1], `up at scale ${scale}`);
    }
  });

  it("keeps items of one row (centers off by a rounding pixel) out of up / down", () => {
    const items = [at(0, 0), at(200, 0.5), at(0, 100)];
    assert.strictEqual(navTarget(items, items[0], 0, 1), items[2]);
    assert.strictEqual(navTarget(items, items[2], 0, -1), items[0], "the one in line, not the row's other item");
    assert.strictEqual(navTarget(items, items[1], 0, -1), undefined);
  });

  it("sized items: right goes along the row of wrapped buttons, not to a nearer-centered one below", () => {
    // Row 1: a wide button then a wide one; row 2: a narrow one under the first's right half
    const box = (x: number, y: number, width: number): NavPoint => ({ x, y, width, height: 50 });
    const items = [box(150, 25, 300), box(472, 25, 320), box(260, 87, 120), box(500, 87, 300)];
    assert.strictEqual(navTarget(items, items[0], 1, 0), items[1], "the row's next button");
    assert.strictEqual(navTarget(items, items[1], -1, 0), items[0]);
    assert.strictEqual(navTarget(items, items[0], 0, 1), items[2], "down: the one below");
    assert.strictEqual(navTarget(items, items[2], 1, 0), items[3]);
    assert.strictEqual(navTarget(items, items[3], 0, -1), items[1], "up: the one overlapping it");
  });

  it("prefers the item in line over a nearer one off to the side", () => {
    const items = [at(0, 0), at(80, 50), at(0, 100)];
    assert.strictEqual(navTarget(items, items[0], 0, 1), items[2]);
  });
});
