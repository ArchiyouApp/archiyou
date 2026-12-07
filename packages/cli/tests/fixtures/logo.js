// logo: a plate with a logo from a geometry param, for the CLI tests
units('mm');
$PARAMS.define('LOGO', 'geometry', { formats: ['svg'], dims: 2, fit: [80, 80] });

plate = boxbetween([-50, -50, -5], [50, 50, 0]).name('plate');
if (!$LOGO.isEmpty()) { print('logo', Math.round($LOGO.bbox().width()), 'x', Math.round($LOGO.bbox().depth())); }
