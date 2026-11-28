import { GameObjects, Geom, type Scene } from 'phaser'
import { ROAD_WIDTH } from '@shared/games/car-roquelike/constants'
import { piecesInPlay, roadTail, type Road, type RoadPiece } from '@shared/games/car-roquelike/road'
import { DIRT_TEXTURE, DIRT_TILE, DIRT_TILE_SCALE, ensureDirtTexture } from '../cars/ground'
import { drawRoadPiece } from '../cars/roadDrawing'
/** The piece being deleted is redrawn (cut at the deletion line) whenever the line moved this far. */
const ROAD_REDRAW_STEP = 9

/** A road piece being drawn: its Graphics, bounds for culling, and where along the road it's drawn from. */
interface DrawnPiece {
  piece: RoadPiece
  graphics: GameObjects.Graphics
  bounds: Geom.Rectangle
  drawnFrom: number
}

/**
 * The ground: endless dirt (a TileSprite re-fitted to the camera's view each frame) and the road,
 * one Graphics per piece in play, added as it comes into play (off screen), destroyed once it's deleted
 * behind the front, and culled to the view (Graphics are re-tessellated every frame they render).
 */
export class RoadView {
  private dirt: GameObjects.TileSprite
  private layer: GameObjects.Layer
  /** The road being drawn (this round's). */
  private road: Road | undefined
  private pieces: DrawnPiece[] = []
  /** Index in `road.pieces` of the next piece to draw once it's in play. */
  private nextPiece = 0

  constructor(private scene: Scene, parent: GameObjects.Layer) {
    ensureDirtTexture(scene)
    this.dirt = scene.add.tileSprite(0, 0, DIRT_TILE, DIRT_TILE, DIRT_TEXTURE).setOrigin(0).setTileScale(DIRT_TILE_SCALE)
    this.layer = scene.add.layer()
    parent.add([this.dirt, this.layer])
  }

  /**
   * Keep the drawn road in step with the road in play: pieces coming into play are drawn, deleted
   * ones go, and the piece the deletion line is in is redrawn from that line (only when it has
   * moved a bit). A new round's road replaces everything.
   */
  sync(road: Road, frontS: number) {
    if (road !== this.road) {
      for (const drawn of this.pieces) drawn.graphics.destroy()
      this.pieces = []
      this.nextPiece = 0
      this.road = road
    }
    const tail = roadTail(road, frontS)

    // Deleted pieces go; the one the tail is in is cut there
    let deleted = 0
    while (deleted < this.pieces.length && pieceEnd(this.pieces[deleted].piece) <= tail) {
      this.pieces[deleted++].graphics.destroy()
    }
    if (deleted > 0) this.pieces.splice(0, deleted)
    const first = this.pieces[0]
    if (first && (first.drawnFrom < tail - ROAD_REDRAW_STEP || first.drawnFrom > tail)) {
      this.drawPiece(first, Math.max(first.piece.startS, tail))
    }

    // Pieces come into play
    for (const inPlay = piecesInPlay(road, frontS); this.nextPiece < inPlay; this.nextPiece++) {
      const piece = road.pieces[this.nextPiece]
      if (pieceEnd(piece) <= tail) continue
      const drawn = { piece, graphics: this.scene.add.graphics(), bounds: new Geom.Rectangle(), drawnFrom: 0 }
      this.layer.add(drawn.graphics)
      this.drawPiece(drawn, Math.max(piece.startS, tail))
      this.pieces.push(drawn)
    }
  }

  /** Fit the dirt to the camera's view and only render the road pieces in it. */
  updateView(view: Geom.Rectangle) {
    // The dirt covers the view plus a margin; it moves in whole tiles, so its pattern stays fixed to the world
    const x = Math.floor((view.x - DIRT_TILE) / DIRT_TILE) * DIRT_TILE
    const y = Math.floor((view.y - DIRT_TILE) / DIRT_TILE) * DIRT_TILE
    this.dirt.setPosition(x, y).setSize(view.width + DIRT_TILE * 3, view.height + DIRT_TILE * 3)

    for (const drawn of this.pieces) drawn.graphics.setVisible(Geom.Rectangle.Overlaps(view, drawn.bounds))
  }

  /** (Re)draw a piece from `fromS` (along the road) to its end: asphalt, edge lines, center line. */
  private drawPiece(drawn: DrawnPiece, fromS: number) {
    const { piece } = drawn
    drawn.drawnFrom = fromS
    // (A "lanes" road's pieces: lanes in alternating grays, a double yellow center line)
    drawRoadPiece(drawn.graphics.clear(), piece,
      { width: ROAD_WIDTH, lanes: piece.lanes, fromU: fromS - piece.startS, startS: piece.startS }, drawn.bounds)
  }
}

const pieceEnd = (piece: RoadPiece) => piece.startS + piece.length
