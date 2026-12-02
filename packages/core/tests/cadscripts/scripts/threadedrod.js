// threadedrod
// A threaded rod from standard operations only: a helix, a tooth swept along it, a union.
// The fifth argument of sweep() is a fixed up direction: along the helix axis it keeps the
// tooth in its axial plane, so the thread does not twist.

// Right hand: 10 turns with a pitch of 1.5 on radius 5
path = helix(5, 15, 3600);
tooth = polyline([4.1, 0, -0.7], [5, 0, 0], [4.1, 0, 0.7], [4.1, 0, -0.7]);
thread = tooth.sweep(path, true, false, null, [0, 0, 1]);
rod = cylinder(4.15, 17).moveTo(0, 0, 7.5).union(thread).name('rod');

// Left hand on a cone (semi-angle -3: narrowing upwards): 6 turns with a pitch of 1.5
taperPath = helix(5, 9, 2160, [20, 0, 0], [0, 0, 1], true, -3);
taperTooth = polyline([24.1, 0, -0.6], [25, 0, 0], [24.1, 0, 0.6], [24.1, 0, -0.6]);
taperThread = taperTooth.sweep(taperPath, true, false, null, [0, 0, 1]).name('taperthread');
