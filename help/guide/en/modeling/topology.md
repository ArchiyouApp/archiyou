---
title: "Modeling with topology primitives"
order: 305
---
In the [introduction](/guide/introduction/language-basics/) we mentioned that all the models in Archiyou are build with the BREP primitives: *vertices*, *edges*, *wires*, *faces*, *shells* and *solids* that are tightly hierarchically connected to each other: An *edge* is a (specific) sequence of vertices, a wire of *edges* and so on.

:::caution
If this section is a bit too theoretic for you. Just skip ahead to [Constructive Solid Geometry Modeling](/guide/modeling/csg/) which is more hands-on. You can always learn about topology primitives later! ☕
:::

## Starting (infinite) small: Points, Vectors and Vertices

There are no models without points. Most of the time you see them defined as an array [x,y,z] (3D) or [x,y] (2D) but Sketch for example also offers polar coordinates and relative coordinates. At that moment they are just series of coordinates that you can use to make Points, Vectors or Vertices:

``` js
vert = vertex(100,0,0);
vec = vector(100,0,0);
pnt = point(100,0,0);
```

So given that an array like [100,0,0] can be turned into a point, vector and vertex; what is the difference between these three?

* Point: is just that - a 2D/3D point in space - it has very little properties or actions. It's basically a mathematical construct
* Vector: A Vector can be seen as a point with an extra property: magnitude. So where a point is just [100,0,0] a Vector [100,0,0] s seen as the entity between [0,0,0] and [100,0,0], so with a *magnitude* or length of 100 units. It has also a direction: it *points* somewhere. Vectors can also be *added* together, *subtracted* or *normalized*. See [Wikipedia](https://en.wikipedia.org/wiki/Vector_(mathematics_and_physics)) for a general introduction or [Here for a fun one](https://www.mathsisfun.com/algebra/vectors.html)
* Vertex: A Vertex is a point Shape and is thus visible where a Point is not in Archiyou. Vertices (and not Points or Vectors) are the building blocks of a model by combining into Edges, Edges into Wires, Wires into Faces and so on.

Have a look at all the API reference manual for all the properties and methods of Points, Vectors and Vertices.

:::tip
Archiyou tries to make it easier working with points, vectors or vertices by transforming when needed so you don't have to care so much about the distinction! Also a given point as [10,20] without the z coordinate defaults to z = 0. You can even write [100] for [100,0,0]!
:::

## Edges

Edges are sequences of Vertices. Most of the time they have 2 Vertices but can have more (with Splines for example). There are multiple types of Edges: *Lines*, *Arcs*, *Circles* and *Splines*. You can create them like this:

![Edges](./modeling-edges.png)

``` js
l = line([0,0,0],[100,0,0]); // a straight line edge
print(l.type()); // Output: Edge
print(l.edgeType()); // Output: Line
a = arc([0,0,0],[100,200,0],[200,0,0]); // an arc ~ half a circle
print(a.edgeType()); // Output: Circle (because arcs are pieces of a circle!)
spl = spline([[0,0,0],[100,100,0],[200,0,0],[300,0,0]]);
print(spl.edgeType()); // Output: BSplineCurve
// ==> an elegant curved line spline through 4 points
```

This doesn't look like much but there is a lot that you can already to with just points and lines! In fact having a strong diagram makes it so much easier to control even the most complicated Shapes in the later stage.

![Edges experiment](./modeling-edges-example.png)

``` js
s = spline([[0,0,0],[100,100,100],[200,0,0],[300,100,0]]);
l = line([0,0,0],[300,100,0]);
startPoints = s.populated(50); // generate 50 points on the spline
endPoints = l.populated(50); // generate 50 points on the line

startPoints.forEach( (curPoint,i) => {
        otherPoint = endPoints[i];
        if (!curPoint.equals(otherPoint)) // to avoid zero length Edges at start and end
        {
            line(curPoint, otherPoint); // make a Line between curPoint and otherPoint
        }
    }
);
```

## Wires

Wires are connecting sequences of Edges. It doesn't matter what type of Edges (*Lines*, *Arcs*, *Splines* etc ); all can be joined into a Wire as long as their start or end Vertices touch each other.

![Make Wire from Edges](./modeling-wires-example.png)

``` js
a = arc([0,0,0],[100,50,0],[200,0,0]);
l = line([200,0,0],[100,-50,0]);
w = wire(a,l);
w.close(); // closing the Wire by adding a closing Line Edge to it
```

:::tip
A closed Wire as the above is still just a linear series of Edges. You can convert in to a Face surface with *w.toFace()*. More information on it below!
:::

If you want to quickly create a Wire from a sequence of Vertices and connecting them with line Edges:

``` js
w = wire(
    [0,0,0],
    [200,100,0],
    [400,0,100],
    [600,-100,-100],
    [800,100,-50]).color('blue');
```
![Make Wire from Vertices](./modeling-wires-lines.png)

You can also use combine() (see below) to create Wires from Edges.

:::tip
If you are working with models that are based on a lot of 2D lines (Edges and Wires) you probably want to look at the Sketcher!
:::


## Faces

All those Vertices, Edges and Wires are nice, but if you need something more substantial - meaning a model with surfaces or even solid - then you need Faces. A Face is a closed sequence of Edges. So a closed Wire can be converted into a Face without any work.

![Make Wire from Vertices](./modeling-faces.png)

``` js
// create a closed Wire
triangle = wire([0,0,0],[100,100,0],[200,0,0]).close();
triangleFace = triangle.toFace(); // convert that Wire to a Face without any work
triangleFace.move(0,0,100); // move Face a bit up to see it better
```

As in the image above you can see the difference between a closed Wire and a Face by the fill and of course also in the Scene Navigator [reference to User Guide].

### non planar faces!

Faces in a BREP system can be non-planar (unlike in mesh modeling). This is actually a very powerful feature that we can use in [Advanced Surface Modeling](/guide/modeling/surface/).

![Extruding](./modeling_nonplanar_faces.png)

``` js
a = arc([0,0,0],[100,100,50],[200,0,0]);
s = spline([[200,0,0],[200,-50,200],[100,150,300],[100,100,400]]);
l = line([100,100,400],[0,0,0]);
sh = face(a,s,l); // it actually becomes a Shell instead of a Face
```

:::caution
Non-planar Faces can have a maximum of 4 Edges. Planar ones are unlimited!
:::

## Shells and Solids

Continuing on in the hierarchy of topology. A Shell is a connected sequence of Faces and can be created with a list of Edges or Faces. The same goes for a Solid, which consists of one or more Shells that enclose a space. But you would probably notice that creating Shells and Solids out of Vertices, Edges, Wires and Faces becomes rather tedious. That's where operations and later more advanced ways of modeling come in.

## Operations: Extruding, Sweeping, Lofting

### Extruding

With extrude you can create surfaces or solids by 'pushing' *profile* Shapes (Vertices, Edges, Wires, Faces) along a straight line with a given length. Extruding generates a higher order Shape (*Vertex => Edge*, *Edge => Face*, *Face => Solid*).

![Extruding](./modeling-extrude.png)

``` js
// extruding a Vertex gives an Edge
vertex(0,0,0).extrude(100).color('blue');

// open Edge or Wire result in Face(s)
line([100,0,0],[100,200,0])
    .extrude(100).color('red');

// close Wires will result in Solid:
wire([300,0,0],[400,100,0],[200,100,0])
    .close().extrude(100).color('green');
arc([500,0,0],[500,100,-20],[600,0,50])
    .close().extrude(100).color('purple');

```

The direction used for extrusion is usually automatically chosen ( based on order of topology, normal of workplane or the z-axis) but can also be given:

![Extrude along normals](./modeling-extrude-normal.png)

``` js
vertex(0,0,0).extrude(100,[-1,1,1]); // extrude in direction [-1,1,1]
edge([100,0,0],[100,200,0]).extrude(-100, [0,-1,-1]);
// extrude in direction [0,-1,-1] and the other way (-100)
wire([300,0,0],[400,100,0],[200,100,0])
    .close().extrude(100, [-0.5,0,1]);
```

If you use minus sign in the extrusion length the direction is reversed.

:::tip
Lofting can be done with all Wires and Faces, even the non-planar ones!
:::

### TwistExtrude

Want to make a Shape like a screw thread or a spiral staircase? *Shape*.twistExtrude() is the method for you:

![TwistExtrude](./modeling_topology_twistextrude.png)
```js
profile = rect(10,100);
twist = profile.twistExtrude(100,360);
```

You have to be a bit careful though, it can generate rather complicated heavy models.

### Sweeping

Sweeping is extruding along a given Edge or Wire called a *spine*. An example:

![Sweeping](./modeling-sweep.png)
``` js
profile = circle(50); // a simple circle
// a spline as the sweep spine
spine = spline([0,0,0],[200,-50,300],[100,150,450],[100,100,600]);
pipe = profile.sweeped(spine);
```

### Lofts

With a loft you can create advanced surfaces or solids by describing them with *profiles* (basically Vertices, Edges or Wires). The result Shape is a interpolation between these profiles and either a Face, Shell or Solid. Some examples:

![Lofts](./modeling-lofts.png)

``` js
// a surface (Shell) Loft
a = arc([0,0,0],[100,100,50],[200,0,0]);
profile = wire([0,0,200],[0,50,200],[200,50,300],[200,0,300]);
a.lofted(profile).move(0,200,0); // make a loft and move a bit so we can see it

// a solid Loft
c = circle(100).move(400,0,300); // create circle and move a bit out of the way
r = rect(100,50).move(400);
c.lofted(r).move(0,300,0).color('blue'); // create loft and move a bit

```

:::tip
Lofting can be done with all Wires and Faces, even the non-planar ones!
:::

:::tip
If given multiple profiles to loft it creates a smooth curved Shape with interpolation. When lofting sequentially with each profile you can get a linearly interpolated Shape.
![Linear Loft or smooth Lofts](./modeling_topology_loft_smooth_or_linear.png)
:::


## Revolving

With revolve you can be create a Solid Shape by rotating a linear Shape (Edge, Wire) along a axis like with a lathe machine.
An example:

![Lofts](./modeling_topology_revolve.png)

```js
s = spline([0,0,0],
            [50,0,50],
            [100,0,100],
            [200,0,200],
            [150,0,300],
            [150,0,400],
            [0,0,500]);

s.revolved(360,[0,0,0],[0,0,300]).color('red'); // 360 degrees for a closed Solid Shape
s.revolved(120,[0,0,0],[0,0,300]).color('blue').move(400); // less for a segment of it
```

## Accessing Subshapes

Every Shape except the rudimentary Vertex consists of its topological subshapes. You can always access them:

``` js
    box = geom.Box();
    box.vertices(); // 8 vertices
    print(box.vertices()) // console: ShapeCollection< shapes=[...] >
    // A ShapeCollection behaves a lot like an array too!
    box.edges(); // the 12 line edges of the box
    print (box.edges()[0].subType()); // console: Line
    box.wires(); // the 6 closed and coplanar Wires
    print(box.wires().length) // console: 6
    print(box.wires()[0].subType()) // console: CoplanarClosed
    box.faces(); // the 6 faces enclosing the box
    box.shells(); // 1 enclosing shell

    // extract a face from the box as a own Shape and move around
    box.faces()[0].copy().move([0,0,100]);
```

:::caution
Subshape accessors like vertices() return a ShapeCollection of references to the subshapes; they remain part of the Shape. When you want to extract them and use them to build something else use Shape.copy()
:::

## Selectors

If you need to select specific parts of a Shape with a bit more finesse than *subshape accessors* Archiyou offers *Selectors* [TODO: TO REFERENCE]. Especially in combination with advanced operations like *fillet* and *chamfer/bevel* they are very powerful. Some examples:

``` js
    // Overview of selectors:
    box = geom.Box(100); // box of size 100
    box.select('E|Z'); // 4 Edges parallel to Z-axis
    box.select('E||front'); // 4 Edges that are part of the front Face
    box.select('F||top'); // top Face
    box.select('V@X=-50'); // 4 Vertices with x coordinate of -50
    box.select('E::line'); // all 12 line Edges of the Box
    box.select('V<<->[-100,0,0]'); // 4 Vertices closest to point [-100,0,0]

```

See [Access parts of your model](/guide/modeling/model-org/) for more information on subshapes and selectors.


## Transforming Shapes

In conventional CAD software it's sometimes a task to find the right *way* to create something based on something else and you might need to find a certain conversion hid away in some menu. This will break the intuitive design flow although that intuition might be under-defined.
Archiyou tries to go along with it and create something anyway that can be iterated upon. Transforming between (collections of) topologies (while maintaining topology validity) is an important part of that:

|        | Vertex     | Edge    | Wire                               | Face                      | Shell                         | Solid                      |
|--------|------------|---------|------------------------------------|---------------------------|-------------------------------|----------------------------|
| Vertex |            | -       | -                                  | -                         | -                             | -                          |
| Edge   | vertices() populated() |         | toWire()                           | -                         | -                             | -                          |
| Wire   | vertices() populated() | edges() segmentized() |                                    | toFace() will try close() | toShell() [single Wire Shell] |                            |
| Face   | vertices() populated() | edges() segmentized()| wires() outerWires() innerWires() |                           | toShell() [single Face Shell] | -                          |
| Shell  | vertices() populated()| edges() segmentized() | wires() outerWires() innerWires()  | faces()                   |                               | toSolid() will try close() |
| Solid  | vertices() populated()| edges() segmentized() | wires() outerWires() innerWires()  | faces()                   | shells()                      |                            |

Some methods might come in handy when deep-diving into Shape conversions:

* *Shape*.checkDowngrade(): *AnyShape* - If a Shape can be easily downgraded (for example when a Shell only has one Face, or a Wire only one Edge) return downgraded Shape

## Combining Shapes

For now there are limited ways to combining topology Shapes after they are created. Here as some possibilities:

* *ShapeCollection*.upgrade() : *ShapeCollection* - Try to create higher order Shapes from given collection. For example by combining connected edges into a Wire:

```js
l = line([-100,0,0],[0,0,0]);
a = arc([0,0,0],[100,100,0],[0,0,200]);
// combine and added to scene
c = collection(l,a).upgraded();
```

In the future we'll offer more ways to intuitively combine and transform Shapes. Here is an overview:

| collection of | Vertices   | Edge(s)                  | Wire(s)                                                  | Face(s)                                        | Shell(s)                                    | Solid(s)                                    |
|---------------|------------|--------------------------|----------------------------------------------------------|------------------------------------------------|---------------------------------------------|---------------------------------------------|
| Vertices      |            | collection of Line Edges | Wire with Line Edges                                     | try to close Wire                              | pointcloud reconstruction (not implemented) | pointcloud reconstruction (not implemented) |
| Edges         | vertices() |                          | combine into one or more Wires planar: OC EdgesToWires() | try to close Wire(s) planar: OC WiresToFaces() | check connected try fill()                  | check closed try close()                    |
| Wires         | vertices() | edges()                  |                                                          | try to close Wire(s) into Faces                | check connected try fill()                  | check closed try close()                    |
| Faces         | vertices() | edges()                  | wires()                                                  |                                                | check connected try fill()                  | check closed try close()                    |
| Shells        | vertices() | edges()                  | wires()                                                  | faces()                                        |                                             | check closed try close()                    |
| Solids        | vertices() | edges()                  | wires()                                                  | faces()                                        | shells()                                    |                                             |

## Who is next to whom: topology()

The methods above give you the vertices, edges and faces of a Shape as Shapes: loose copies that know nothing of each other. With *topology()* (or *topo()* for short) you get them as they hang together: every edge knows its faces, every face its neighbours.

``` js
b = box(100, 200, 300);
t = b.topology();
print(t); // <Topology 8 vertices, 12 edges, 6 faces>
face = t.faces()[0];
print(face.neighbours().length); // 4
print(t.edges(e => e.length > 250).length); // the 4 standing edges

// make Shapes of what you found, and put them in the scene
t.edges(e => e.length > 250).shapes().addToScene().color('red');
```

| | What you can ask |
|---|---|
| Vertex | point, x, y, z, valence (how many edges meet there), edges(), faces(), neighbours() |
| Edge | length, angle, start, end, middle, direction, faces(), vertices(), neighbours(), boundary, loose, curved, source, sources, link, landsOn() |
| Face | area, normal, center, planarity, vertices(), holes(), edges(), neighbours(), source, landings() |
| All of it | vertices(), edges(), faces(), closed(), manifold(), boundary(), check(), dual(), graph() |

* The *angle* of an edge is the turn between its two faces: 0 when they are flat, 90 on the corner of a box, negative on an inside corner. Two panels that meet there are both cut at half that angle.
* The *source* is the Shape that an edge or face came from. An edge that two Shapes share has both in *sources*.
* Every element has an *id* such as E12, by its place in the model. It is the same every time you run the script, as long as the model is.
* Give elements a name with *tag()* and find them again by it: `t.edges(e => e.angle > 45).tag('sharp')`, then `t.edges('sharp')`.

:::caution
A topology is a snapshot. When you move or cut the Shape afterwards the topology stays as it was: ask for a new one.
:::

### A collection as one

The topology of a collection takes all its Shapes together: ends that meet are one vertex, edges that coincide are one edge. That makes a structure out of loose lines, and *graph()* finds your way in it:

``` js
frame = collection(
    line([0,0,0],[0,0,300]),
    line([0,0,300],[400,0,300]),
    line([400,0,300],[400,0,0]),
    line([400,0,300],[600,0,300]), // sticks out
);
t = frame.topology();
g = t.graph();
foot = t.vertices(v => v.z === 0)[0];
tip = t.vertices(v => v.x === 600)[0];
print(g.path(foot, tip).length); // the shortest way over the lines
print(g.components().length); // 1: it is all connected
print(g.bridges().length); // lines without which it falls apart
```

`t.graph('faces')` does the same from face to face.

### Ways, rings and contours

What you can ask the graph of a frame:

| | What it gives |
|---|---|
| path(from, to) | The shortest way from one vertex to another |
| distances(from) | The shortest ways from one or more vertices to all others at once |
| separatePaths(from, to) | As many ways as there are that share no edge: that many have to fail before nothing holds |
| bottleneck(from, to) | The fewest edges that have to go before nothing connects the two: where it is weakest |
| tree() | The edges of least length together that still connect everything |
| rings() | The smallest rings of edges: the bays and the triangles of a frame |
| bridges(), cutVertices() | The edges and the vertices that everything behind them hangs on alone |
| components() | The pieces that are not connected to each other |

And *outline()* of the topology itself gives the outer contour of a flat frame, without what sticks out:

``` js
W = 4000; H = 2500;
wall = collection(
    line([0,0,0],[W,0,0]), line([0,0,H],[W,0,H]),
    line([0,0,0],[0,0,H]), line([2000,0,0],[2000,0,H]), line([W,0,0],[W,0,H]),
    line([0,0,0],[2000,0,H]).name('brace'),
);
t = wall.topology({ splitAtJunctions: true, splitAtCrossings: true });

// the contour: edges in order. corners() gives the vertices they go along
contour = t.outline()[0];
print(contour.reduce((sum, e) => sum + e.length, 0)); // 13000
print(contour.corners().length); // 6: also where the middle post stands

// a ring of three is stiff, one of four can lean over
rings = t.graph().rings();
print(rings.map(ring => ring.length)); // 3,3,4

// from every vertex to the ground
down = t.graph().distances(t.vertices(v => v.z === 0));
top = t.vertices(v => v.x === 2000 && v.z === H)[0];
print(down.to(top)); // 2500
down.path(top).edges.shapes().addToScene().color('red');

// every vertex sends its load down its shortest way: what comes through each edge
loads = down.loads(v => v.z === H ? 10 : 0);
print(loads.through(loads.busiest())); // 10

// how many ways hold it up?
print(t.graph().separatePaths(top, t.vertices(v => v.z === 0)).length); // 4
```

Is the wall stiff? *motions()* gives the ways a flat frame can still move when some vertices are held. Every joint is taken as a hinge, but a line that runs on past a joint stays straight, and a face that was drawn is a stiff plate. Counting triangles does not tell: a house braced only upstairs still leans over.

``` js
t = wall.topology({ splitAtJunctions: true, splitAtCrossings: true });
print(t.motions(t.vertices(v => v.z === 0)).length); // 0: stiff

// without its brace
t = wall.filter(l => l.name() !== 'brace').topology({ splitAtJunctions: true });
lean = t.motions(t.vertices(v => v.z === 0))[0];
print(lean.vertices.length); // 3: the ones at the top
print(lean.direction(lean.vertices[0])); // 1,0,0: sideways
```

This says nothing about forces, and it is for flat frames only. For those in 3D, and for how strong a frame is, use the *struct* module.

*loads()* shows which edges are on the way of most. It is not a calculation of forces: a load takes one way, and does not divide over several.

The length of an edge is what a way costs. Give your own to *path()*, *distances()* and *tree()* when it is something else: `t.graph().distances(ground, e => e.length * (e.source.name() === 'brace' ? 2 : 1))`.

When the frame is not flat, take a flat part of it: `t.outline(e => e.start.y === 0 && e.end.y === 0)`.

### Rooms from lines

Lines that cross or touch halfway are not joined by themselves; *check()* tells you about them. Split them with the options *splitAtJunctions* and *splitAtCrossings*. For a flat drawing, such as the walls of a floorplan, *rooms* does both and makes a face of every region the lines enclose:

``` js
walls = collection(
    rect(800, 600),
    line([0,-300,0],[0,300,0]),
    line([0,0,0],[400,0,0]),
);
t = walls.topology({ rooms: true });
t.faces().forEach(room => print(room.id + ': ' + room.area + ', next to ' + room.neighbours().join(' and ')));
```

### Beams that lie on each other

Beams are drawn by their centre lines, and those of a rafter and the plate it lies on do not meet: they pass each other at half the height of both. With *joinWithin* lines that pass closer than that distance are joined by a *link*: an edge of its own between the two points where they are nearest. The lines themselves stay where they are.

``` js
plate = line([0,0,3000],[4000,0,3000]);
rafter = line([1000,-500,3090],[1000,2000,3090]); // 90 above the plate
t = collection(plate, rafter).topology({ joinWithin: 100 });
link = t.edges(e => e.link)[0];
print(link.length); // 90
print(t.graph().components().length); // 1: joined

// the vertices at both ends of a link are one joint
joints = t.graph().components(e => e.link).filter(vertices => vertices.length > 1);
```

*joinWithin* also splits lines where they meet. In a drawing of walls it closes the gap of a line that stops just short of another.

### Plates that stand on each other

Faces are neighbours when they share an edge. The shelf of a cabinet does not share one with the side it stands against: its edge lies in the middle of that face. Such an edge *lands on* the face, and the two know of each other:

``` js
side = planeBetween([0,0,0],[0,600,500]);
shelf = planeBetween([0,0,250],[1000,600,250]);
t = collection(side, shelf).topology();
edge = t.edges(e => e.landsOn().length > 0)[0];
print(edge.length); // 600
print(edge.faces()[0].source === shelf); // true: the face it is a side of
print(edge.landsOn()[0].source === side); // true: the face it lies in
print(t.graph('faces').components().length); // 1: joined
```

The face that is landed on is not cut: ask it for its *landings()*. Only flat faces with straight sides are landed on, and a line can land too: a beam on a floor.

Two plates that meet along their sides share an edge only when those sides are the same from end to end. With *splitAtJunctions* a longer side is split where the shorter one ends, and *splitAtCrossings* does the same where sides cross.

### Panels: a frame in every face

*make.panelize()* uses the topology to make buildable panels of a mesh: a geodesic dome, a folded roof, a faceted wall. Every flat face gets a frame of beams, with three corners or more, also with inward corners or a hole. The beams are cut on two axes: along their length at half the angle with the next panel, and at both ends by a mitre with a tilted blade. So the panels close against each other.

``` js
// a small pavilion: four slanted sides and a flat top, open below
side = polyline([-1500,-1500,0],[1500,-1500,0],[700,-700,900],[-700,-700,900]).close().tmp().toFace().tmp();
shape = collection([0, 90, 180, 270].map(turn => side.copy().rotateZ(turn, [0,0,0])), plane(1400, 1400).tmp().move(0, 0, 900));
frames = make.panelize(shape, { width: 38, stock: 89, gap: 2, boards: 12 });

print(frames.panels.map(p => p.type)); // A,A,A,A,B
frames.panels.filter(p => p.type === 'B').forEach(p => p.beams.forEach(b => b.shape.color('red')));
calc.table('cutlist', frames.cutlist);
calc.table('boards', frames.boardlist);
```

* *width* is the thickness of the timber. Give the *depth* of the beams, or the height of the timber as *stock* and they get as deep as fits in it after the slanted cuts.
* *corner* is `'mitre'` or `'butt'`, where one beam runs through and the next stands against it.
* *boards* puts a board of that thickness on the outside. Both sides: `boards: { outside: 12, inside: 9 }`. Their edges are sawn at the angle of the joint, so that they close; with `edges: 'square'` they are cut straight and stay clear of each other. It can also be a function of the face, for a window or a panel without a board.
* With `boards: { outside: 12, sheet: [2500, 1250] }` boards that are larger than a sheet are divided in as few pieces as it can, one way or two ways. Behind every seam comes a stud from beam to beam, and the boards stay *gap* apart there.
* *skip* leaves faces out, by a function or a tag: `skip: 'door'`.
* Open sides that lie in one plane together, like the foot of a dome, are cut along that plane, so it stands flat on the ground. `boundary: 'square'` cuts them square to their panel.

In `frames.panels` every panel has its *face*, *beams*, *studs* and *boards*. Panels of the same beams have the same *type* (A, B, ...), and so have equal beams (1, 2, ...), with *mirrored* when it is a mirror image. Each row of *cutlist* gives for one sort of beam the angles, and next to every angle the square size to set it out with:

| | |
|---|---|
| length, outer | From point to point, and along the outer edge |
| bevel, lean | Half the angle with the next panel, and how far the beam leans in over its depth. Below zero in a valley |
| stock | Height of the timber it is sawn from |
| mitre, across | The cut on the outer face: its angle from square, and along the beam |
| slope, down | The same on the side of the beam |
| tilt | How far the blade tilts on a saw set to the mitre |
| trim | What goes off the tip where more than three panels meet and the beams would run into each other |

A row of *boardlist* gives the smallest rectangle a sort of board comes out of (*length* and *width*), the angles of its edges (*bevels*) and how much smaller its other face is there (*runs*). Boards are only divided when they have a *sheet*: without it, check that they fit yours. Studs are in the *cutlist* as S1, S2, ...

:::caution
Faces have to be flat. Three points always are; faces with four corners or more often are not, and then make.panelize() stops and says which. Divide those in triangles. Curved faces are refused too.
:::

Let's quickly move on to [Constructive Solid Geometry modeling](/guide/modeling/csg/) which is a bit simpler.
