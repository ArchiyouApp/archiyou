// spacecurve
// Curves that do not lie in one plane, as paths: a polyline in space with rounded corners
// swept into a pipe, and a spline through points in space swept into a rail.

// Three legs, no two corners in one plane
route = polyline([0, 0, 0], [100, 0, 0], [100, 80, 0], [100, 80, 60]).fillet(20);
pipe = circle(5).sweep(route).name('pipe');

// A spline through four points in space
course = spline([0, 0, 0], [50, 20, 20], [100, -10, 50], [150, 30, 30]).move(0, -60, 0);
rail = rect(6, 6).move(0, -60, 0).sweep(course).name('rail');
