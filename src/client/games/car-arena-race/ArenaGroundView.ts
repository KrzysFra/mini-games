import { Math as PMath, type GameObjects, type Geom, type Scene } from 'phaser'
import { ROAD_WIDTH } from '@shared/games/car-arena-race/arena'
import { buildingCorners, type MapBuilding } from '@shared/games/car-arena-race/building'
import { mapPieceShapes, roadLanes, type MapPiece } from '@shared/games/car-arena-race/map-piece'
import { DIRT_TEXTURE, DIRT_TILE, DIRT_TILE_SCALE, ensureDirtTexture } from '../cars/ground'
import { drawRoadAsphalt, drawRoadMarkings, type PieceDrawOptions } from '../cars/roadDrawing'

/**
 * How part `part` of a map piece is drawn: a plain piece `ROAD_WIDTH` wide; a `road` piece's lanes (its
 * start's along the first part, then going to its end's along the second).
 */
function partOptions(piece: MapPiece, part: number, startS = 0): PieceDrawOptions {
  if (piece.kind !== 'road') return { width: ROAD_WIDTH, startS }
  const [lanes, endLanes] = roadLanes(piece)
  return { width: ROAD_WIDTH, startS, lanes: { from: lanes, to: part === 0 ? lanes : endLanes } }
}

/** Buildings: a red block with a black outline. */
export const COLOR_BUILDING = 0xc0392b
const COLOR_BUILDING_OUTLINE = 0x000000
const BUILDING_OUTLINE_WIDTH = 4

/**
 * car-arena-race's ground for a fixed view: dirt over the whole view, and a map's road pieces on
 * it, every piece's asphalt first, then all the markings (so crossing roads keep their lines), then the
 * buildings on top. The
 * game draws its map once; the map editor redraws whenever the map changes.
 */
export class ArenaGroundView {
  private asphalt: GameObjects.Graphics
  private markings: GameObjects.Graphics
  private buildings: GameObjects.Graphics

  constructor(scene: Scene, view: Geom.Rectangle) {
    ensureDirtTexture(scene)
    // A tile of margin all round; whole tiles, so the pattern is the same as everywhere else
    const x = Math.floor(view.x / DIRT_TILE - 1) * DIRT_TILE
    const y = Math.floor(view.y / DIRT_TILE - 1) * DIRT_TILE
    scene.add.tileSprite(x, y, view.width + DIRT_TILE * 3, view.height + DIRT_TILE * 3, DIRT_TEXTURE)
      .setOrigin(0).setTileScale(DIRT_TILE_SCALE)
    this.asphalt = scene.add.graphics()
    this.markings = scene.add.graphics()
    this.buildings = scene.add.graphics()
  }

  /** Draw these pieces and buildings (instead of the ones drawn before). */
  draw(pieces: readonly MapPiece[], buildings: readonly MapBuilding[] = []) {
    this.asphalt.clear()
    this.markings.clear()
    this.buildings.clear()
    // Every outline first (twice as wide: the fills cover its inner half), then every fill, so
    // overlapping buildings read as one shape with one outline (e.g. a block with cut-off corners)
    const outlines = buildings.map(building => buildingCorners(building).map(({ x, y }) => new PMath.Vector2(x, y)))
    this.buildings.lineStyle(2 * BUILDING_OUTLINE_WIDTH, COLOR_BUILDING_OUTLINE)
    for (const corners of outlines) this.buildings.strokePoints(corners, true, true)
    this.buildings.fillStyle(COLOR_BUILDING)
    for (const corners of outlines) this.buildings.fillPoints(corners, true)
    for (const piece of pieces) {
      mapPieceShapes(piece).forEach((shape, part) => drawRoadAsphalt(this.asphalt, shape, partOptions(piece, part)))
    }
    for (const piece of pieces) {
      // A `road` piece's parts as one road: its dashes carry on across the joint
      let startS = 0
      mapPieceShapes(piece).forEach((shape, part) => {
        drawRoadMarkings(this.markings, shape, partOptions(piece, part, startS))
        startS += shape.length
      })
    }
  }
}
