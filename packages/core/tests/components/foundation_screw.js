/**
  A simple foundation screw 
*/

$PARAMS.define('LENGTH', 'number', { label: 'Size', description: 'Total length of foundation screw', units: 'mm', default: 1500, min: 600, max: 3000, step: 100 });
$PARAMS.define('DIAMETER', 'options', { label: 'DIAMETER', description: 'Diameter of screw', order: 1, default: 140, options: [60, 76, 89, 114, 140, 168, 219, 273] });

//// SETTINGS ////
FLANGE_THICKNESS = 8;
FLANGE_DIAMETER = 200;


/* Basic calculation for an estimation on how much load it can carry
    (based on solid sand ground)
  */

SAND_FACTOR = 0.2; // between 0.15 (loose sand) and 0.25 (compacted)
LOAD_KG = Math.round(SAND_FACTOR * $DIAMETER**2 * $LENGTH/1000);


head = circle(FLANGE_DIAMETER/2).extrude(FLANGE_THICKNESS);
shaft = circle($DIAMETER/2).extrude(-$LENGTH)

print(LOAD_KG)


//// PRODUCTS ////
// What it is, as a product of the make database (MAKE_DATABASE): the shaft and its head plate are
// one pile. By id: the make database's piles are 76, 89 or 114 thick, this one is drawn
// at $DIAMETER (fit: false). A model that places this screw has it as one of its parts.

PILE_PRODUCT = 'ground-screw-76x1500-headplate';
collection(head, shaft).product(PILE_PRODUCT, { asOne: true, fit: false, label: 'foundation screw' });
