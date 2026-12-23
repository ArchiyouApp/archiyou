// ur_floor_foundation
// A ground screw foundation with the ground floor on it, as a component: rim beams all around,
// span beams across the width with insulation between them, a cement-bonded board underneath and
// an OSB floor on top, on ground screws along the perimeter. Its parts are what a model using it
// gets, counted per m2 of floor.

$PARAMS.define('WIDTH', 'number', { label: 'WIDTH', group: 'main', order: 0, default: 4000, min: 2000, max: 6000, step: 1 });
$PARAMS.define('DEPTH', 'number', { label: 'DEPTH', group: 'main', order: 1, default: 3000, min: 2000, max: 7000, step: 1 });
$PARAMS.define('SEGMENT_BEAMS_Y', 'list', { label: 'SEGMENT_BEAMS_Y', group: 'main', order: 2, description: 'Triple beams at these depths from front of floor construction', default: [] });
$PARAMS.define('DOUBLE_CENTER_BEAM', 'boolean', { label: 'DOUBLE_CENTER_BEAM', group: 'details', order: 0, default: true });

// the component it is: published per m2, as wide and deep as its params say
make.component('ground_screw_foundation', { unit: 'm2', size: { length: Math.max($WIDTH, $DEPTH), height: Math.min($WIDTH, $DEPTH) } });

//// SETTINGS ////

BEAM_SECTION_WIDTH = 38; 
BEAM_SECTION_HEIGHTS = [100, 140, 184, 235, 286]; 

BEAM_SPAN_CTC = 2440/6;
BEAM_SPAN_DOUBLE = $DOUBLE_CENTER_BEAM;

// to support bents we need enforcements 
// - these lines basically divide the floor up in segments
BEAM_TRIPLE_AT_Y = ($SEGMENT_BEAMS_Y.length > 0) ? $SEGMENT_BEAMS_Y : [$DEPTH/2]; 


FOUNDATION_SCREWS_MAX_SPAN = 2000; 

//// CALCULATED PARAMS ////

minBeamSectionHeight = $WIDTH/20; // 1:20 span to height
BEAM_SECTION_HEIGHT = BEAM_SECTION_HEIGHTS.find((h) => h >= minBeamSectionHeight);
SPAN_NEEDS_EXTRA_SUPPORT = false;
if(!BEAM_SECTION_HEIGHT)
{
  // if not found set max section and flag
  BEAM_SECTION_HEIGHT = BEAM_SECTION_HEIGHTS[BEAM_SECTION_HEIGHTS.length-1];
  SPAN_NEEDS_EXTRA_SUPPORT = true;
}
RING_BEAMS_NUM = ($WIDTH < 3000) ? 2 : 3; 



layer('diagram').color('blue');

outline = rect($WIDTH, $DEPTH);
inline = outline.copy().offset(-RING_BEAMS_NUM*BEAM_SECTION_WIDTH).color('grey').dashed();
centerlineWidth = line([-$WIDTH/2-500,0],[$WIDTH/2+500,0]).dashed().color('grey');
centerlineDepth = line([0,-$DEPTH/2-500],[0, $DEPTH/2+500]).dashed().color('grey');

layer('ringbeams').color('red');

// make left, front and then mirror

front = group();
left = group();

new Array(RING_BEAMS_NUM).fill()
.forEach((n,i) => {
      // front
      front.add(
        box(
                $WIDTH-((i)*BEAM_SECTION_WIDTH*2), BEAM_SECTION_WIDTH, BEAM_SECTION_HEIGHT)
                .align(outline, 'frontbottom', 'front')
                .name('ringBeamFront' + i)
                .moveY(BEAM_SECTION_WIDTH*i)
      );
      // left
      left.add(
                box(
                  BEAM_SECTION_WIDTH, $DEPTH-((i+1)*BEAM_SECTION_WIDTH*2), BEAM_SECTION_HEIGHT)
                .align(outline, 'leftbottom', 'left')
                .name('ringBeamLeft' + i)
                .move(BEAM_SECTION_WIDTH*i)
      )
    }
)

right = group(left.copy().mirrorX(0))
    .forEach((s) => s.name(s.name().replace('Left', 'Right')));
back = group(front.copy().mirrorY(0))
  .forEach((s) => s.name(s.name().replace('Front', 'Back')));

layer('spanbeams').color('blue');

// span beams are centered, the there is always a beam 
// (and if SPAN_BEAM_CENTER_DOUBLE flag) on the width centerline

beamSegmentLines = collection(BEAM_TRIPLE_AT_Y.map((y) =>
            line([-$WIDTH/2,0,0],[$WIDTH/2,0,0])
              .moveToY(y-$DEPTH/2)
              .dashed().name('beamEnforced')));

// make beam
beamSpan = inline.bbox().width();
// get center beam (or center, first from front if even)
beamSegmentCenterIndex = Math.floor(beamSegmentLines.length/2);

spanBeam = box(beamSpan, BEAM_SECTION_WIDTH, BEAM_SECTION_HEIGHT)
            .tmp()
            .moveZ(BEAM_SECTION_HEIGHT/2);

segmentBeams = collection();

beamSegmentLines.forEach((l, i, col) => {
    const fillDir = (i > beamSegmentCenterIndex) ? 'y' : '-y';
    
    // first make triple enforced beam
    beamCenter = spanBeam.copy().addToScene().moveToY(l.center().y);
    beamBack = beamCenter.copy().moveY(BEAM_SECTION_WIDTH);
    beamFront = beamCenter.copy().moveY(-BEAM_SECTION_WIDTH);
    segmentBeams.add(
        beamCenter, 
        beamBack,
        beamFront
    )
    beamCenter.color(200,0,0);
    // fill in the spaces between with normal beams
    beamStart = (i > beamSegmentCenterIndex) ? beamBack : beamFront;
    beamEnd = (i === 0 || i === beamSegmentLines.length -1) 
                  ? (fillDir === '-y') ? (front.at(2) || front.at(1)) : (back.at(2) || back.at(1)) // lower floor widths have only two outer beams
                  : (fillDir === '-y') ? beamSegmentLines.at(i-1) : beamSegmentLines.at(i+1)
    beamStart.rowFill(beamEnd, BEAM_SPAN_CTC, fillDir, 'even', false);

    // center beam - both directions
    if(i === beamSegmentCenterIndex)
    {
      beamStart.rowFill(beamSegmentLines.at(i+1) || (back.at(2) || back.at(1))
                        , BEAM_SPAN_CTC, 'y', 'even', false);
    }
    
});


layer('foundation').color('green');

outsideLine = outline.copy().offset(-RING_BEAMS_NUM*BEAM_SECTION_WIDTH/2)
    .dashed();

numScrewsWidth = Math.ceil(outsideLine.bbox().width() 
        / FOUNDATION_SCREWS_MAX_SPAN) + 1;

numScrewsDepth = Math.ceil(outsideLine.bbox().depth() 
        / FOUNDATION_SCREWS_MAX_SPAN) + 1;

screw = $component('foundation_screw')
    .model().color('green')
    .align(outsideLine, 'centertop', 'leftfront')
    
screwDepth = screw.bbox().depth();


screwsWidthCTC = outsideLine.bbox().width()/(numScrewsWidth-1);
screwsWidthDist =  screwsWidthCTC - screwDepth;
screwsDepthCTC = outsideLine.bbox().depth()/(numScrewsDepth-1);
screwsDepthDist = screwsDepthCTC - screwDepth;

screwsLeft = screw.row(numScrewsDepth,screwsDepthDist,[0,1,0]);
screwsRight = screwsLeft.copy().mirrorX(0);

frontScrew = screw.copy();
// between the corners: the rows left and right have those
screwsFront = collection(new Array(Math.max(0, numScrewsWidth-2))
              .fill()
              .map((n,i) => 
                  frontScrew.copy()
                    .move((i+1)*screwsWidthCTC)
              ));
screwsBack = screwsFront.copy().mirrorY(0);
frontScrew.hide(); // the template of the front row: its first is the corner of the left row

//// TOP BOARDS ////
layer('boards').color('brown');
boards = make.boarding({ width: $DEPTH, height: $WIDTH, 
                  stockWidth: 2440, stockHeight: 1220, leftover: true })
        .rotateZ(-90, [0,0,0])
        .move(-$WIDTH/2, $DEPTH/2, BEAM_SECTION_HEIGHT)
        .extrude(18);



//// INSULATION AND BOTTOM BOARD ////
// Insulation between the span beams, as deep as they are, inside the rim beams; a cement-bonded
// board under the beams closes the floor from below
layer('insulation').color('#f2b8c6');
INNER_X = $WIDTH/2 - RING_BEAMS_NUM*BEAM_SECTION_WIDTH;
INNER_Y = $DEPTH/2 - RING_BEAMS_NUM*BEAM_SECTION_WIDTH;
spanBeamYs = layer('spanbeams').shapes().solids().toArray()
    .map(b => [b.bbox().minY(), b.bbox().maxY()])
    .sort((a, b) => a[0] - b[0]);
// the gaps between the beams, from the front rim beams to the back ones
bays = spanBeamYs.concat([[INNER_Y, INNER_Y]])
    .reduce(({ y, gaps }, [y0, y1]) => ({ y: Math.max(y, y1), gaps: (y0 - y > 1) ? [...gaps, [y, y0]] : gaps }), { y: -INNER_Y, gaps: [] })
    .gaps;
// in layers of batts, at most 240 thick
INSULATION_LAYERS = Math.ceil(BEAM_SECTION_HEIGHT/240);
insulation = collection(bays.flatMap(([y0, y1], i) => Array.from({ length: INSULATION_LAYERS }, (n, l) =>
    boxBetween([-INNER_X, y0, l*BEAM_SECTION_HEIGHT/INSULATION_LAYERS], [INNER_X, y1, (l + 1)*BEAM_SECTION_HEIGHT/INSULATION_LAYERS])
        .name('insulation'))));

layer('bottomBoard').color('grey');
BOTTOM_BOARD_THICKNESS = 12;
bottomBoard = boxBetween([-$WIDTH/2, -$DEPTH/2, -BOTTOM_BOARD_THICKNESS], [$WIDTH/2, $DEPTH/2, 0]).name('bottomBoard');

// align left,front at origin
all().move($WIDTH/2, $DEPTH/2, -BEAM_SECTION_HEIGHT)



//// DOCS ////

/** The sizes of the top view, as lines of their own (a level through it would cut every beam and
 *  screw head): outside the floor the width and the depth, in front and on the left the ground
 *  screws centre to centre, on the right the span beams from the front (a triple one at its centre) */
function floorDims()
{
    const OUT = 350; // between a chain and the floor, and between two chains
    const chain = (points, from, to, offset) => points.slice(1).forEach((p, i) =>
        line(from(points[i]), to(p)).hide().dim({ offset }));
    // the screws by their shafts' centres: the row in front and the one on the left
    const centres = layer('foundation').shapes().onlyVisible().toArray()
        .filter(s => /shaft/i.test(s.name() ?? ''))
        .map(s => s.bbox().center());
    const minY = Math.min(...centres.map(c => c.y));
    const minX = Math.min(...centres.map(c => c.x));
    const along = (values) => [...new Set(values.map(v => Math.round(v)))].sort((a, b) => a - b);
    const xs = along(centres.filter(c => Math.abs(c.y - minY) < 1).map(c => c.x));
    const ys = along(centres.filter(c => Math.abs(c.x - minX) < 1).map(c => c.y));
    // a line along +x has its dimension at -y (in front) for a positive offset, one along +y at +x
    chain(xs, x => [x, minY, 0], x => [x, minY, 0], minY + OUT);
    line([0, 0, 0], [$WIDTH, 0, 0]).hide().dim({ offset: minY + 2*OUT });
    chain(ys, y => [minX, y, 0], y => [minX, y, 0], -(minX + OUT));
    line([0, 0, 0], [0, $DEPTH, 0]).hide().dim({ offset: -(minX + 2*OUT) });

    // the span beams, a triple one (beams closer together than a beam's height) at its centre
    const beams = layer('spanbeams').shapes().solids().toArray().map(b => b.bbox().center().y).sort((a, b) => a - b)
        .reduce((groups, y) =>
        {
            const last = groups[groups.length - 1];
            return (last && y - last[last.length - 1] < 2*BEAM_SECTION_WIDTH) ? [...groups.slice(0, -1), [...last, y]] : [...groups, [y]];
        }, [])
        .map(g => g.reduce((sum, y) => sum + y, 0) / g.length);
    chain(along([0, ...beams, $DEPTH]), y => [$WIDTH, y, 0], y => [$WIDTH, y, 0], OUT);
}

function docPipeline()
{
    // every part once, lettered, the letters on the parts: the plan has the list, the top view the
    // letters (an elevation carries them along; project() does not)
    parts = make.parts();
    parts.list();
    floorDims();
    const topview = all().exclude(boards).elevation('top', { hiddenLines: true });
    const iso = all().iso([-1,-1,1], { hiddenLines: true, dims: false, labels: false });
    return { topview, iso }
}

//docPipeline(); 

docs.create('spec')
  .page('plan')
  .size('A4')
  .titleblock({ title: 'Foundation Floor', designer: 'URBUILD' })
  .pipeline(docPipeline)
  .view('topview')
  .caption('Top view')
  .autoScale()  
  .shapes('topview')
  .width(0.6)
  .height(1.0)
  .pivot('topright')
  .position(0.6, 1)
  .table('parts list', { title: 'Parts' })
  .position(0.6, 0.985)
  .width(0.4)
  .view('iso')
  .shapes('iso')
  .width(0.3)
  .height(0.3)
  .pivot(1,0)
  .position(0.78, 0)


//// PRODUCTS ////
// What the parts are, as products of the make database (MAKE_DATABASE). A model using this
// foundation has them as its parts (make.parts()); a model that takes this component reads
// them as published. The work on each product comes from its recipe in the make database (fetch,
// cut, position, screw in a ground screw, ...); what depends on its use here is added below (WORK).
// The ground screws are products of their own component (foundation_screw).

// finger-jointed only where longer than SLS comes
collection(layer('ringbeams').shapes(), layer('spanbeams').shapes()).solids()
    .product(['SLS', 'SLS-FINGERJOINTED'], { label: 'rim and span beams' });
boards.product('osb-18-se-1220x2440', { label: 'floor' });
// a batt of 240 fills a bay of 235, two of 140 one of 286
insulation.product('WOODFIBER-FLEX', { tolerance: 10, label: 'insulation between the span beams' });
bottomBoard.product('cement-board-12', { label: 'bottom board' });

// What the model does not show: the edge boards all around (sold 4 m long), the tape on the
// floor's board joints and along the walls, the screws
FLOOR_AREA = $WIDTH*$DEPTH*1e-6;
PERIMETER = 2*($WIDTH + $DEPTH)/1000;
ROUGH_BOARD_LENGTH = 4; // m
make.add('rough-board-32x200', { pcs: Math.ceil(PERIMETER/ROUGH_BOARD_LENGTH), length: PERIMETER, cut_length: 0.2*4 }, { label: 'edge boards all around' });
boardSeams = (boards.toArray().reduce((sum, b) => sum + 2*(b.bbox().width() + b.bbox().depth()), 0) - 2*($WIDTH + $DEPTH)) / 2 / 1000;
make.add('tape-universal-60', { length: boardSeams + PERIMETER }, { label: 'floor board joints, and along the walls' });
make.add('tape', { length: boardSeams }, { label: 'floor board joints' });
make.add('seal_joints', { length: PERIMETER }, { label: 'along the walls' });
numPiles = layer('foundation').shapes().onlyVisible().toArray().filter(s => /shaft/i.test(s.name() ?? '')).length;
numSpanBeams = layer('spanbeams').shapes().solids().toArray().length;
make.add('screw-galvanized-6x100', { pcs: Math.ceil((RING_BEAMS_NUM - 1)*PERIMETER/0.4) + 3*2*numSpanBeams + 4*numPiles },
    { label: 'rim beams laminated every 400 mm, 3 per span beam end, 4 per pile head' });
make.add('screw-galvanized-4.5x50', { pcs: Math.ceil(2*12*FLOOR_AREA) }, { label: 'floor and bottom board: 12 per m2' });

//// WORK ////
// What the recipes of the products do not say, because it depends on how they are used here:
// the span beam positions marked out on the front and back rim beams, and the foundation set out
// and squared up (once, whatever its size)
make.add('mark_out', { length: 2*$WIDTH/1000 }, { label: 'span beam positions on the rim beams' });
make.add('set_out', { pcs: 1 }, { label: 'foundation', per: 'element' });
make.add('square_up', { pcs: 1 }, { label: 'beam grid', per: 'element' });
