//! cadrs-wasm: the cadrs B-rep kernel behind a handle API for JavaScript.
//!
//! A [`KShape`] is one shape of the kernel's OCCT-like shape layer (`cadrs_kernel::cadquery`):
//! a vertex, edge, wire, face, shell, solid or compound. Shapes are immutable: every operation
//! returns a new one. Points and vectors cross the boundary as flat `[x, y, z, ...]` arrays,
//! lengths are mm, angles degrees unless a name says otherwise.

use cadrs_kernel::cadquery::ext;
use cadrs_kernel::cadquery::{self as cq, CqError, EdgeGeom, Plane, Shape, ShapeType, make, ops};
use cadrs_kernel::native::{Affine, Curve, NurbsCurve, P3, V3};
use cadrs_kernel::{
    BodyId, DistanceTarget, EdgeId, FaceId, Kernel, PointClass, ProjClass, ProjCurve,
    ProjVisibility, ProjectOptions, Tessellation, ViewFrame,
};
use nalgebra::{Matrix3, Point3, Vector4};
use wasm_bindgen::prelude::*;

mod curves;
mod obb;

type R<T> = Result<T, JsError>;

fn err(e: CqError) -> JsError
{
    JsError::new(&e.to_string())
}

fn kerr(e: cadrs_kernel::KernelError) -> JsError
{
    JsError::new(&e.to_string())
}

fn fail<T>(m: &str) -> R<T>
{
    Err(JsError::new(m))
}

fn v3(a: &[f64]) -> R<V3>
{
    if a.len() < 3
    {
        return fail("a point or vector takes three numbers");
    }
    Ok(V3::new(a[0], a[1], a[2]))
}

fn pts(a: &[f64]) -> Vec<V3>
{
    a.chunks_exact(3).map(|c| V3::new(c[0], c[1], c[2])).collect()
}

fn flat(v: &V3) -> Vec<f64>
{
    vec![v.x, v.y, v.z]
}

fn kind(name: &str) -> R<ShapeType>
{
    ShapeType::of_name(name).ok_or_else(|| JsError::new(&format!("unknown shape type '{name}'")))
}

fn geoms(shapes: &[KShape]) -> Vec<EdgeGeom>
{
    shapes.iter().flat_map(|s| s.s.edge_geoms()).collect()
}

fn inner(shapes: &[KShape]) -> Vec<Shape>
{
    shapes.iter().map(|s| s.s.clone()).collect()
}

fn wrap(shapes: Vec<Shape>) -> Vec<KShape>
{
    shapes.into_iter().map(KShape::of).collect()
}

/// An affine map from 12 numbers, row by row: `[m00 m01 m02 tx, m10 m11 m12 ty, m20 m21 m22 tz]`.
fn affine(m: &[f64]) -> R<Affine>
{
    if m.len() != 12
    {
        return fail("a transform takes 12 numbers (3 rows of a 3x4 matrix)");
    }
    Ok(Affine {
        m: Matrix3::new(m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]),
        t: V3::new(m[3], m[7], m[11]),
    })
}

/// A plane of an origin, normal and (optional, may be empty) x direction.
fn plane(origin: &[f64], normal: &[f64], x_dir: &[f64]) -> R<Plane>
{
    let x = if x_dir.len() >= 3 { Some(v3(x_dir)?) } else { None };
    Plane::new(v3(origin)?, x, v3(normal)?).map_err(err)
}

/// Sets up the module: panics are reported to the console.
#[wasm_bindgen(start)]
pub fn start()
{
    #[cfg(feature = "console_error_panic_hook")]
    console_error_panic_hook::set_once();
}

/// The kernel's name and the commit this build binds.
#[wasm_bindgen(js_name = kernelInfo)]
pub fn kernel_info() -> String
{
    let name = ext::with_kernel(|k| k.name());
    format!("cadrs ({name}) 457433c")
}

/// One shape of the kernel.
#[wasm_bindgen]
pub struct KShape
{
    s: Shape,
}

impl KShape
{
    fn of(s: Shape) -> Self
    {
        Self { s }
    }

    fn body(&self) -> R<ext::BodyGuard>
    {
        ext::body(&self.s).map_err(err)
    }

    /// This shape as one side of a distance query, with what keeps its body alive.
    fn target(&self) -> R<(DistanceTarget, Option<ext::BodyGuard>)>
    {
        if self.s.shape_type() == ShapeType::Vertex
        {
            return Ok((DistanceTarget::Point(Point3::from(self.s.center())), None));
        }
        match ext::source(&self.s)
        {
            Some((g, 'f', i)) => Ok((DistanceTarget::Face(g.id(), FaceId(i as u64)), Some(g))),
            Some((g, 'e', i)) => Ok((DistanceTarget::Edge(g.id(), EdgeId(i as u64)), Some(g))),
            _ =>
            {
                let g = self.body()?;
                Ok((DistanceTarget::Body(g.id()), Some(g)))
            }
        }
    }
}

//// CONSTRUCTORS ////

/// A vertex.
#[wasm_bindgen(js_name = makeVertex)]
pub fn make_vertex(x: f64, y: f64, z: f64) -> KShape
{
    KShape::of(Shape::vertex(V3::new(x, y, z)))
}

/// The straight edge from `a` to `b`.
#[wasm_bindgen(js_name = makeLine)]
pub fn make_line(a: &[f64], b: &[f64]) -> R<KShape>
{
    Ok(KShape::of(Shape::edge(EdgeGeom::line(v3(a)?, v3(b)?).map_err(err)?)))
}

/// A circle or arc of it about `center` square to `normal`, from `a1` to `a2` degrees.
#[wasm_bindgen(js_name = makeCircle)]
pub fn make_circle(radius: f64, center: &[f64], normal: &[f64], a1: f64, a2: f64) -> R<KShape>
{
    let g = make::circle(radius, v3(center)?, v3(normal)?, a1, a2, true).map_err(err)?;
    Ok(KShape::of(Shape::edge(g)))
}

/// The arc from `a` through `m` to `b`.
#[wasm_bindgen(js_name = makeArc)]
pub fn make_arc(a: &[f64], m: &[f64], b: &[f64]) -> R<KShape>
{
    let g = make::three_point_arc(v3(a)?, v3(m)?, v3(b)?).map_err(err)?;
    Ok(KShape::of(Shape::edge(g)))
}

/// The cubic spline through points (flat xyz).
#[wasm_bindgen(js_name = makeSpline)]
pub fn make_spline(points: &[f64], periodic: bool) -> R<KShape>
{
    let p = pts(points);
    if p.len() < 2
    {
        return fail("a spline takes at least two points");
    }
    let g = make::spline(&p, None, periodic, None, false).map_err(err)?;
    Ok(KShape::of(Shape::edge(g)))
}

/// A B-spline within `tol` of the points.
#[wasm_bindgen(js_name = makeSplineApprox)]
pub fn make_spline_approx(points: &[f64], tol: f64) -> R<KShape>
{
    let g = make::spline_approx(&pts(points), tol).map_err(err)?;
    Ok(KShape::of(Shape::edge(g)))
}

/// A Bézier curve of control points, rational when `weights` has one for each.
#[wasm_bindgen(js_name = makeBezier)]
pub fn make_bezier(points: &[f64], weights: &[f64]) -> R<KShape>
{
    let p = pts(points);
    if p.len() < 2
    {
        return fail("a Bezier curve takes at least two control points");
    }
    if weights.is_empty()
    {
        return Ok(KShape::of(Shape::edge(make::bezier(&p).map_err(err)?)));
    }
    let poles: Vec<P3> = p.iter().map(|v| P3::from(*v)).collect();
    let c = NurbsCurve::try_bezier(&poles, weights).map_err(kerr)?;
    let (t0, t1) = c.range();
    Ok(KShape::of(Shape::edge(EdgeGeom { curve: Curve::nurbs(c), t0, t1 })))
}

/// A B-spline curve by its degree, knots and control points (weights optional).
#[wasm_bindgen(js_name = makeNurbs)]
pub fn make_nurbs(degree: usize, knots: &[f64], points: &[f64], weights: &[f64]) -> R<KShape>
{
    let cps: Vec<Vector4<f64>> = pts(points)
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let w = weights.get(i).copied().unwrap_or(1.0);
            Vector4::new(p.x * w, p.y * w, p.z * w, w)
        })
        .collect();
    let c = NurbsCurve::new(degree, knots.to_vec(), cps).map_err(kerr)?;
    let (t0, t1) = c.range();
    Ok(KShape::of(Shape::edge(EdgeGeom { curve: Curve::nurbs(c), t0, t1 })))
}

/// A helix as a wire.
#[wasm_bindgen(js_name = makeHelix)]
pub fn make_helix(
    pitch: f64,
    height: f64,
    radius: f64,
    center: &[f64],
    dir: &[f64],
    cone_angle: f64,
    lefthand: bool,
) -> R<KShape>
{
    let e = make::helix(pitch, height, radius, v3(center)?, v3(dir)?, cone_angle, lefthand)
        .map_err(err)?;
    Ok(KShape::of(Shape::wire(e)))
}

/// One wire of edges (and wires), put in an order that joins them.
#[wasm_bindgen(js_name = makeWire)]
pub fn make_wire(edges: Vec<KShape>) -> R<KShape>
{
    let g = geoms(&edges);
    if g.is_empty()
    {
        return fail("a wire takes at least one edge");
    }
    Ok(KShape::of(Shape::wire(make::assemble(g).map_err(err)?)))
}

/// The wires edges chain into end to end (within `tol`, the kernel's own when 0).
#[wasm_bindgen(js_name = chainEdges)]
pub fn chain_edges(edges: Vec<KShape>, tol: f64) -> Vec<KShape>
{
    let t = if tol > 0.0 { Some(tol) } else { None };
    make::chain_edges(geoms(&edges), t)
        .into_iter()
        .map(|w| KShape::of(Shape::wire(w)))
        .collect()
}

/// Segments between consecutive points.
#[wasm_bindgen(js_name = makePolygon)]
pub fn make_polygon(points: &[f64], close: bool) -> R<KShape>
{
    Ok(KShape::of(Shape::wire(make::polygon(&pts(points), close).map_err(err)?)))
}

/// A planar face of an outer wire and holes (on the wires' own plane).
#[wasm_bindgen(js_name = makeFace)]
pub fn make_face(outer: &KShape, holes: Vec<KShape>) -> R<KShape>
{
    let o = outer.s.edge_geoms();
    let h: Vec<Vec<EdgeGeom>> = holes.iter().map(|w| w.s.edge_geoms()).collect();
    let pl = make::wires_plane(std::slice::from_ref(&o), None).map_err(err)?;
    Ok(KShape::of(make::face(&pl, &o, &h).map_err(err)?))
}

/// Faces from closed wires: a wire inside another is a hole in it.
#[wasm_bindgen(js_name = makeFaces)]
pub fn make_faces(wires: Vec<KShape>) -> R<Vec<KShape>>
{
    let w: Vec<Vec<EdgeGeom>> = wires.iter().map(|w| w.s.edge_geoms()).collect();
    Ok(wrap(make::faces_from_wires(&w, None).map_err(err)?))
}

/// A surface filling a closed chain of edges (planar, or a Coons patch of three or four).
#[wasm_bindgen(js_name = makeFilledFace)]
pub fn make_filled_face(wire: &KShape) -> R<KShape>
{
    let g = wire.body()?;
    let curves: Vec<cadrs_kernel::FillCurve> = (0..g.brep().edges().len())
        .map(|i| cadrs_kernel::FillCurve::Edge { body: g.id(), edge: EdgeId(i as u64) })
        .collect();
    let r = ext::with_kernel(|k| k.fill(&cadrs_kernel::FillSpec { curves, source: 0 }))
        .map_err(kerr)?;
    Ok(KShape::of(ext::of_body(r.bodies[0])))
}

/// Faces sewn at their edges into a shell.
#[wasm_bindgen(js_name = makeShell)]
pub fn make_shell(faces: Vec<KShape>) -> R<KShape>
{
    Ok(KShape::of(ops::sew(&inner(&faces)).map_err(err)?))
}

/// The solid a closed shell bounds.
#[wasm_bindgen(js_name = makeSolid)]
pub fn make_solid(shell: &KShape) -> R<KShape>
{
    Ok(KShape::of(ops::solid_of_shell(&shell.s).map_err(err)?))
}

/// Shapes together.
#[wasm_bindgen(js_name = makeCompound)]
pub fn make_compound(shapes: Vec<KShape>) -> KShape
{
    KShape::of(Shape::compound(inner(&shapes)))
}

/// A box of sizes `l, w, h` with its corner at `corner`.
#[wasm_bindgen(js_name = makeBox)]
pub fn make_box(l: f64, w: f64, h: f64, corner: &[f64]) -> R<KShape>
{
    Ok(KShape::of(make::make_box(l, w, h, v3(corner)?, V3::z()).map_err(err)?))
}

/// A sphere about `center`.
#[wasm_bindgen(js_name = makeSphere)]
pub fn make_sphere(r: f64, center: &[f64]) -> R<KShape>
{
    Ok(KShape::of(make::sphere(r, v3(center)?, V3::z(), -90.0, 90.0, 360.0).map_err(err)?))
}

/// A cylinder from `base` along `dir`.
#[wasm_bindgen(js_name = makeCylinder)]
pub fn make_cylinder(r: f64, h: f64, base: &[f64], dir: &[f64], angle: f64) -> R<KShape>
{
    Ok(KShape::of(make::cylinder(r, h, v3(base)?, v3(dir)?, angle).map_err(err)?))
}

/// A cone (frustum) from `base` along `dir`.
#[wasm_bindgen(js_name = makeCone)]
pub fn make_cone(r1: f64, r2: f64, h: f64, base: &[f64], dir: &[f64], angle: f64) -> R<KShape>
{
    Ok(KShape::of(make::cone(r1, r2, h, v3(base)?, v3(dir)?, angle).map_err(err)?))
}

/// A torus about `center` square to `dir`.
#[wasm_bindgen(js_name = makeTorus)]
pub fn make_torus(r1: f64, r2: f64, center: &[f64], dir: &[f64]) -> R<KShape>
{
    Ok(KShape::of(make::torus(r1, r2, v3(center)?, v3(dir)?).map_err(err)?))
}

/// A string's glyph outlines as closed wires in the XY plane (`font`: a font file's bytes).
#[wasm_bindgen(js_name = makeTextWires)]
pub fn make_text_wires(font: &[u8], text: &str, size: f64, halign: &str, valign: &str)
-> R<Vec<KShape>>
{
    let w = make::text_wires(font, text, size, halign, valign).map_err(err)?;
    Ok(w.into_iter().map(|e| KShape::of(Shape::wire(e))).collect())
}

//// BOOLEANS AND OPERATIONS ON SEVERAL SHAPES ////

/// The union of `a` and the others.
#[wasm_bindgen]
pub fn fuse(a: &KShape, others: Vec<KShape>) -> R<KShape>
{
    Ok(KShape::of(ops::fuse(&a.s, &inner(&others)).map_err(err)?))
}

/// `a` without the tools.
#[wasm_bindgen]
pub fn cut(a: &KShape, tools: Vec<KShape>) -> R<KShape>
{
    Ok(KShape::of(ops::cut(&a.s, &inner(&tools)).map_err(err)?))
}

/// What `a` and the tools share.
#[wasm_bindgen]
pub fn common(a: &KShape, tools: Vec<KShape>) -> R<KShape>
{
    Ok(KShape::of(ops::intersect(&a.s, &inner(&tools)).map_err(err)?))
}

/// Where the faces of `a` and `b` meet: a compound of edges (empty when they do not).
#[wasm_bindgen]
pub fn section(a: &KShape, b: &KShape) -> R<KShape>
{
    let (ga, gb) = (a.body()?, b.body()?);
    Ok(KShape::of(Shape::compound(ext::section(&ga.brep(), &gb.brep()).map_err(kerr)?)))
}

/// The pieces of one shape cut by one tool; the shape itself when the tool misses it.
fn split_one(p: &Shape, tool: &Shape) -> Vec<Shape>
{
    let sheet = |s: &Shape| matches!(s.shape_type(), ShapeType::Face | ShapeType::Shell);
    let curve = |s: &Shape| matches!(s.shape_type(), ShapeType::Edge | ShapeType::Wire);
    let pieces_of = |s: Shape| -> Vec<Shape> {
        let solids = s.solids();
        if solids.is_empty() { s.faces() } else { solids }
    };
    if curve(p) || p.shape_type() == ShapeType::Vertex || tool.shape_type() == ShapeType::Vertex
    {
        return vec![p.clone()];
    }
    let cut: Option<Vec<Shape>> = if curve(tool)
    {
        // Curves lying on the faces: each face cut along them
        ext::body(p).ok().and_then(|g| {
            let faces: Vec<FaceId> = (0..g.brep().faces().len()).map(|i| FaceId(i as u64)).collect();
            let curves = tool.edge_geoms().iter().map(ops::path_curve).collect();
            ext::with_kernel(|k| k.split_faces(g.id(), &faces, &cadrs_kernel::SplitTool::Curves(curves)))
                .ok()
                .map(|r| pieces_of(ext::of_body(r.bodies[0])))
        })
    }
    else if sheet(tool)
    {
        ext::body(p).ok().zip(ext::body(tool).ok()).and_then(|(g, t)| {
            let by = cadrs_kernel::SplitTool::Body(t.id());
            // A sheet is cut face by face along the tool; a solid through its volume
            let result = if sheet(p)
            {
                let faces: Vec<FaceId> = (0..g.brep().faces().len()).map(|i| FaceId(i as u64)).collect();
                ext::with_kernel(|k| k.split_faces(g.id(), &faces, &by))
            }
            else
            {
                ext::with_kernel(|k| k.split(g.id(), &by, 0))
            };
            result.ok().map(|r| pieces_of(ext::of_body(r.bodies[0])))
        })
    }
    else
    {
        // A solid tool: what is inside it and what is outside it
        let inside = ops::intersect(p, std::slice::from_ref(tool)).map(|s| ops::members(&s)).unwrap_or_default();
        let outside = ops::cut(p, std::slice::from_ref(tool)).map(|s| ops::members(&s)).unwrap_or_default();
        if inside.is_empty() || outside.is_empty() { None } else { Some([inside, outside].concat()) }
    };
    match cut
    {
        Some(v) if !v.is_empty() => v,
        _ => vec![p.clone()],
    }
}

/// `a` cut in pieces by the tools (solids, faces or shells, or curves lying on its faces): a
/// compound of the pieces. A tool that misses a piece leaves it whole.
#[wasm_bindgen]
pub fn split(a: &KShape, tools: Vec<KShape>) -> KShape
{
    let pieces = tools.iter().fold(ops::members(&a.s), |pieces, tool| {
        pieces.iter().flat_map(|p| split_one(p, &tool.s)).collect()
    });
    KShape::of(Shape::compound(pieces))
}

/// The shapes in OCCT's BRep text format (what a FreeCAD document holds).
#[wasm_bindgen(js_name = exportBrep)]
pub fn export_brep(shapes: Vec<KShape>) -> R<String>
{
    let guards: Vec<ext::BodyGuard> = shapes
        .iter()
        .filter(|s| s.s.shape_type() != ShapeType::Vertex)
        .map(|s| s.body())
        .collect::<R<_>>()?;
    let breps: Vec<_> = guards.iter().map(|g| g.brep()).collect();
    let refs: Vec<&cadrs_kernel::native::Body> = breps.iter().map(|b| b.as_ref()).collect();
    Ok(ext::write_brep(&refs))
}

/// One sheet through open sections (points given as vertices at the ends).
fn loft_sheet(sections: &[KShape]) -> R<Shape>
{
    let sections = sections
        .iter()
        .map(|w| match w.s.shape_type()
        {
            ShapeType::Vertex => cadrs_kernel::CurveSection::Point(Point3::from(w.s.center())),
            _ => cadrs_kernel::CurveSection::Wire(w.s.edge_geoms().iter().map(ops::path_curve).collect()),
        })
        .collect();
    let spec = cadrs_kernel::CurveLoftSpec {
        sections,
        guides: vec![],
        start: Default::default(),
        end: Default::default(),
        source: 0,
    };
    let r = ext::with_kernel(|k| k.loft_curves(&spec)).map_err(kerr)?;
    Ok(ext::of_body(r.bodies[0]))
}

/// The surface through sections that may be open wires (vertices as points at the ends),
/// without end faces: ruled (straight between each pair of sections) or smooth.
#[wasm_bindgen(js_name = loftShell)]
pub fn loft_shell(sections: Vec<KShape>, ruled: bool) -> R<KShape>
{
    if sections.len() < 2
    {
        return fail("a loft needs two sections or more");
    }
    if !ruled || sections.len() == 2
    {
        return Ok(KShape::of(loft_sheet(&sections)?));
    }
    let sheets: Vec<Shape> = sections.windows(2).map(loft_sheet).collect::<R<_>>()?;
    let faces: Vec<Shape> = sheets.iter().flat_map(|s| s.faces()).collect();
    Ok(KShape::of(ops::sew(&faces).map_err(err)?))
}

/// A shape read from OCCT's BRep text format.
#[wasm_bindgen(js_name = importBrep)]
pub fn import_brep(text: &str) -> R<KShape>
{
    let body = ext::read_brep(text.as_bytes()).map_err(|e| JsError::new(&e))?;
    Ok(KShape::of(ext::of_native(body)))
}

/// A loft through wires (and points given as vertices), ruled or smooth.
#[wasm_bindgen]
pub fn loft(sections: Vec<KShape>, ruled: bool) -> R<KShape>
{
    let items: Vec<ops::LoftItem> = sections
        .iter()
        .map(|s| match s.s.shape_type()
        {
            ShapeType::Vertex => ops::LoftItem::Point(s.s.center()),
            _ => ops::LoftItem::Wire(s.s.edge_geoms()),
        })
        .collect();
    Ok(KShape::of(ops::loft(&items, ruled).map_err(err)?))
}

/// The minimum distance between two shapes: `[distance, ax, ay, az, bx, by, bz]`.
#[wasm_bindgen]
pub fn distance(a: &KShape, b: &KShape) -> R<Vec<f64>>
{
    let (ta, _ga) = a.target()?;
    let (tb, _gb) = b.target()?;
    let r = ext::with_kernel(|k| k.min_distance(&ta, &tb)).map_err(kerr)?;
    Ok(vec![r.distance, r.a.x, r.a.y, r.a.z, r.b.x, r.b.y, r.b.z])
}

/// The box enclosing shapes: `[minx, miny, minz, maxx, maxy, maxz]`.
#[wasm_bindgen]
pub fn bounds(shapes: Vec<KShape>) -> R<Vec<f64>>
{
    let b = ops::bounds(&inner(&shapes)).map_err(err)?;
    Ok(vec![b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z])
}

/// A STEP file's shapes (a compound when there are several).
#[wasm_bindgen(js_name = importStep)]
pub fn import_step(bytes: &[u8]) -> R<KShape>
{
    Ok(KShape::of(ops::import_step(bytes).map_err(err)?))
}

/// Shapes as one STEP file.
#[wasm_bindgen(js_name = exportStep)]
pub fn export_step(shapes: Vec<KShape>) -> R<Vec<u8>>
{
    ops::export_step(&Shape::compound(inner(&shapes))).map_err(err)
}

/// Shapes as one binary STL file.
#[wasm_bindgen(js_name = exportStl)]
pub fn export_stl(shapes: Vec<KShape>) -> R<Vec<u8>>
{
    ops::export_stl(&Shape::compound(inner(&shapes))).map_err(err)
}

/// Hidden-line removal of shapes seen along `dir` (2D x along `x_dir`).
///
/// Returns the projected edges as numbers, one record after another:
/// `[visible (1|0), class (0 sharp, 1 smooth, 2 outline), contour (1|0), shape, kind (0 line,
/// 1 arc, 2 polyline), n, then n values]`: a line's `x0 y0 x1 y1`; an arc's
/// `cx cy r sx sy mx my ex ey full`; a polyline's `x y` pairs.
///
/// `contour` marks the lines that bound the shape as seen: the outlines of curved faces, the
/// free edges of faces, and sharp edges between a face turned to the viewer and one turned
/// away (the outer edges of a box seen corner-on). `shape` is the index in `shapes` of the
/// shape the line came from, -1 if unknown.
#[wasm_bindgen]
pub fn project(shapes: Vec<KShape>, dir: &[f64], x_dir: &[f64], hidden: bool, tol: f64)
-> R<Vec<f64>>
{
    let kept: Vec<usize> = shapes
        .iter()
        .enumerate()
        .filter(|(_, s)| s.s.shape_type() != ShapeType::Vertex)
        .map(|(i, _)| i)
        .collect();
    let guards: Vec<ext::BodyGuard> = kept.iter().map(|&i| shapes[i].body()).collect::<R<_>>()?;
    let ids: Vec<BodyId> = guards.iter().map(|g| g.id()).collect();
    let frame = ViewFrame::new(v3(dir)?.into(), v3(x_dir)?.into());
    let opts = ProjectOptions { tolerance: tol, hidden };
    let (p, contours) = ext::with_kernel(|k| -> Result<_, cadrs_kernel::KernelError>
    {
        let p = k.project(&ids, &frame, &opts)?;
        let contours = contour_edges(k, &ids, &p.edges, &frame.dir);
        Ok((p, contours))
    })
    .map_err(kerr)?;
    let mut out = Vec::new();
    p.edges.iter().for_each(|e| {
        out.push(if e.visibility == ProjVisibility::Visible { 1.0 } else { 0.0 });
        out.push(match e.class
        {
            ProjClass::Sharp => 0.0,
            ProjClass::Smooth => 1.0,
            ProjClass::Outline => 2.0,
        });
        let contour = e.class == ProjClass::Outline
            || e.source.and_then(|src| src.edge.map(|ed| contours.contains(&(src.body, ed))))
                .unwrap_or(false);
        out.push(if contour { 1.0 } else { 0.0 });
        out.push(e.source.and_then(|src| kept.get(src.body)).map_or(-1.0, |&i| i as f64));
        match &e.curve
        {
            ProjCurve::Line { start, end } =>
            {
                out.extend([0.0, 4.0, start.x, start.y, end.x, end.y]);
            }
            ProjCurve::Arc { center, radius, start, mid, end, full } =>
            {
                out.extend([
                    1.0, 10.0, center.x, center.y, *radius, start.x, start.y, mid.x, mid.y,
                    end.x, end.y,
                ]);
                out.push(if *full { 1.0 } else { 0.0 });
            }
            ProjCurve::Polyline =>
            {
                out.extend([2.0, (e.points.len() * 2) as f64]);
                e.points.iter().for_each(|q| out.extend([q.x, q.y]));
            }
        }
    });
    Ok(out)
}

/// The sharp edges among `edges` that are part of the contour seen along `dir`: the free edges of
/// faces and shells, and edges between a face turned to the viewer and one turned away (their normals at the edge's
/// middle on either side of the view). As `(body index, edge)`.
fn contour_edges(
    k: &impl Kernel,
    ids: &[BodyId],
    edges: &[cadrs_kernel::ProjEdge],
    dir: &nalgebra::Vector3<f64>,
) -> std::collections::HashSet<(usize, EdgeId)>
{
    let wanted: std::collections::HashSet<(usize, EdgeId)> = edges
        .iter()
        .filter(|e| e.class == ProjClass::Sharp)
        .filter_map(|e| e.source.and_then(|src| src.edge.map(|ed| (src.body, ed))))
        .collect();
    let bodies: std::collections::HashSet<usize> = wanted.iter().map(|(b, _)| *b).collect();
    // Facing within a margin, so a face seen exactly edge-on counts as turned away.
    let front = |n: &nalgebra::Vector3<f64>| n.dot(dir) < -1e-9;
    bodies
        .into_iter()
        .flat_map(|b| {
            let infos = k.edges_light(ids[b]).unwrap_or_default();
            let wanted = &wanted;
            infos.into_iter().filter_map(move |info| {
                if !wanted.contains(&(b, info.id))
                {
                    return None;
                }
                let is_contour = match info.faces
                {
                    [Some(f0), Some(f1)] if f0 != f1 =>
                    {
                        let n0 = k.face_normals_at(ids[b], f0, &[info.mid]).ok()?;
                        let n1 = k.face_normals_at(ids[b], f1, &[info.mid]).ok()?;
                        front(n0.first()?) != front(n1.first()?)
                    }
                    [Some(_), None] | [None, Some(_)] => true, // the free edge of a face or shell
                    _ => false, // a seam, or a wire's edge: it bounds nothing
                };
                is_contour.then_some((b, info.id))
            })
        })
        .collect()
}

//// METHODS ////

#[wasm_bindgen]
impl KShape
{
    /// Its kind: 'Vertex', 'Edge', 'Wire', 'Face', 'Shell', 'Solid' or 'Compound'.
    #[wasm_bindgen(js_name = shapeType)]
    pub fn shape_type(&self) -> String
    {
        self.s.shape_type().name().to_string()
    }

    /// Another handle of the same shape.
    pub fn copy(&self) -> KShape
    {
        KShape::of(self.s.clone())
    }

    /// An identity that two handles of the same (sub)shape share.
    pub fn key(&self) -> String
    {
        let k = self.s.key();
        format!("{}:{}:{}", k.0, k.1, k.2)
    }

    /// Whether the other is the same (sub)shape.
    #[wasm_bindgen(js_name = isSame)]
    pub fn is_same(&self, o: &KShape) -> bool
    {
        self.s.is_same(&o.s)
    }

    /// The sub-shapes of a kind, each once.
    #[wasm_bindgen(js_name = subShapes)]
    pub fn sub_shapes(&self, of: &str) -> R<Vec<KShape>>
    {
        Ok(wrap(self.s.entities(kind(of)?)))
    }

    /// A compound's members; the shape itself otherwise.
    pub fn children(&self) -> Vec<KShape>
    {
        wrap(self.s.children())
    }

    /// The solids and sheets it is made of, compounds opened.
    pub fn members(&self) -> Vec<KShape>
    {
        wrap(ops::members(&self.s))
    }

    /// `[minx, miny, minz, maxx, maxy, maxz]` of the exact geometry.
    pub fn bbox(&self) -> R<Vec<f64>>
    {
        let b = self.s.bounding_box().map_err(err)?;
        Ok(vec![b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z])
    }

    /// A tight oriented box: `[cx cy cz, xx xy xz, yx yy yz, zx zy zz, hx hy hz]` (centre, the
    /// three unit axes, the half sizes along them).
    pub fn obbox(&self) -> R<Vec<f64>>
    {
        Ok(obb::of_points(&self.sample_points()?))
    }

    /// The volume (0 for what has none).
    pub fn volume(&self) -> f64
    {
        match self.s.mass_kind()
        {
            Some(ShapeType::Solid) => self.s.volume().unwrap_or(0.0),
            _ => 0.0,
        }
    }

    /// The faces' total area.
    pub fn area(&self) -> f64
    {
        self.s.area().unwrap_or(0.0)
    }

    /// An edge's or wire's length.
    pub fn length(&self) -> f64
    {
        self.s.length()
    }

    /// The centre of mass.
    pub fn center(&self) -> Vec<f64>
    {
        flat(&self.s.center())
    }

    /// Whether the kernel's check passes.
    pub fn valid(&self) -> bool
    {
        self.s.is_valid()
    }

    /// Whether an edge or wire ends where it starts (a shell: is closed).
    pub fn closed(&self) -> bool
    {
        self.s.is_closed()
    }

    /// Its geometric kind: 'LINE', 'CIRCLE', 'ELLIPSE', 'BSPLINE', 'PLANE', 'CYLINDER', ...
    #[wasm_bindgen(js_name = geomType)]
    pub fn geom_type(&self) -> String
    {
        self.s.geom_type().name().to_string()
    }

    //// EDGES AND WIRES ////

    /// The start point of an edge or wire.
    pub fn start(&self) -> R<Vec<f64>>
    {
        Ok(flat(&self.s.start_point().map_err(err)?))
    }

    /// The end point of an edge or wire.
    pub fn end(&self) -> R<Vec<f64>>
    {
        Ok(flat(&self.s.end_point().map_err(err)?))
    }

    /// The point at a fraction (0..1) of the length of an edge or wire.
    #[wasm_bindgen(js_name = pointAt)]
    pub fn point_at(&self, fraction: f64) -> R<Vec<f64>>
    {
        Ok(flat(&self.s.position_at(fraction, true).map_err(err)?))
    }

    /// The unit tangent at a fraction (0..1) of the length of an edge or wire.
    #[wasm_bindgen(js_name = tangentAt)]
    pub fn tangent_at(&self, fraction: f64) -> R<Vec<f64>>
    {
        Ok(flat(&self.s.tangent_at(fraction, true).map_err(err)?))
    }

    /// An edge's curve at a fraction of its length: `[px py pz, tx ty tz (unit tangent),
    /// nx ny nz (unit principal normal, zero where straight), curvature]`.
    #[wasm_bindgen(js_name = curveAt)]
    pub fn curve_at(&self, fraction: f64) -> R<Vec<f64>>
    {
        let g = self.edge()?;
        Ok(curves::frame_at(&g, g.param_at_fraction(fraction)))
    }

    /// The fraction (0..1) of an edge's length nearest a point, and that point: `[f, x, y, z]`.
    #[wasm_bindgen(js_name = closestOnEdge)]
    pub fn closest_on_edge(&self, p: &[f64]) -> R<Vec<f64>>
    {
        let g = self.edge()?;
        let t = g.param_of(v3(p)?);
        let q = g.point(t);
        let total = g.length();
        let f = if total > 0.0 { g.curve.length(g.t0, t) / total } else { 0.0 };
        Ok(vec![f, q.x, q.y, q.z])
    }

    /// The feet of perpendiculars from a point on an edge's curve, as fractions of its length
    /// with their points: `[f, x, y, z, ...]`.
    #[wasm_bindgen(js_name = perpendicularFeet)]
    pub fn perpendicular_feet(&self, p: &[f64]) -> R<Vec<f64>>
    {
        let g = self.edge()?;
        Ok(curves::feet(&g, v3(p)?))
    }

    /// A circular edge's `[cx cy cz, nx ny nz, r]`; empty when it is not one.
    pub fn circle(&self) -> Vec<f64>
    {
        self.s
            .edge_geoms()
            .first()
            .and_then(|g| g.circle())
            .map(|(c, n, r)| vec![c.x, c.y, c.z, n.x, n.y, n.z, r])
            .unwrap_or_default()
    }

    /// An edge or wire run the other way; faces turned round (their normals the other way).
    pub fn reversed(&self) -> R<KShape>
    {
        match self.s.shape_type()
        {
            ShapeType::Edge => Ok(KShape::of(Shape::edge(self.edge()?.reversed()))),
            ShapeType::Wire =>
            {
                let e: Vec<EdgeGeom> =
                    self.s.edge_geoms().iter().rev().map(|g| g.reversed()).collect();
                Ok(KShape::of(Shape::wire(e)))
            }
            ShapeType::Vertex => Ok(self.copy()),
            // Faces turned round: their normals the other way
            _ =>
            {
                let g = self.body()?;
                let turned = ext::of_native(ext::reversed_faces(&g.brep()));
                Ok(KShape::of(match (self.s.shape_type(), turned.faces().into_iter().next())
                {
                    (ShapeType::Face, Some(f)) => f,
                    _ => turned,
                }))
            }
        }
    }

    /// The edge's curve between two fractions of its length (outside 0..1 extends a line or
    /// an arc along its own curve).
    pub fn trimmed(&self, from: f64, to: f64) -> R<KShape>
    {
        let g = self.edge()?;
        let at = |f: f64| {
            if (0.0..=1.0).contains(&f)
            {
                g.param_at_fraction(f)
            }
            else
            {
                g.t0 + (g.t1 - g.t0) * f
            }
        };
        let (a, b) = (at(from), at(to));
        if !(b > a)
        {
            return fail("an edge is trimmed from a fraction to a larger one");
        }
        if let Curve::Nurbs(n) = &g.curve
        {
            let (lo, hi) = n.range();
            if a < lo - 1e-12 || b > hi + 1e-12
            {
                return fail("a spline edge can't be extended along its curve");
            }
        }
        Ok(KShape::of(Shape::edge(EdgeGeom { curve: g.curve.clone(), t0: a, t1: b })))
    }

    /// Points along an edge or wire within `deflection` of it (flat xyz).
    pub fn polyline(&self, deflection: f64) -> Vec<f64>
    {
        let mut out: Vec<f64> = Vec::new();
        self.s.edge_geoms().iter().for_each(|g| {
            g.polyline(deflection).iter().enumerate().for_each(|(i, p)| {
                let n = out.len();
                let same = i == 0
                    && n >= 3
                    && (V3::new(out[n - 3], out[n - 2], out[n - 1]) - p).norm() < 1e-9;
                if !same
                {
                    out.extend([p.x, p.y, p.z]);
                }
            });
        });
        out
    }

    /// `n + 1` points evenly along the length of an edge or wire.
    #[wasm_bindgen(js_name = pointsAlong)]
    pub fn points_along(&self, n: usize) -> R<Vec<f64>>
    {
        let n = n.max(1);
        let mut out = Vec::with_capacity((n + 1) * 3);
        (0..=n).try_for_each(|i| -> R<()> {
            let p = self.s.position_at(i as f64 / n as f64, true).map_err(err)?;
            out.extend([p.x, p.y, p.z]);
            Ok(())
        })?;
        Ok(out)
    }

    /// `n + 1` points along an edge at even steps of its curve's parameter. Much cheaper than
    /// `pointsAlong()`, which measures the length up to every point: these are as even along
    /// the edge as its parametrization (nearly so for a spline through points).
    #[wasm_bindgen(js_name = pointsAtParams)]
    pub fn points_at_params(&self, n: usize) -> R<Vec<f64>>
    {
        let n = n.max(1);
        let geoms = self.s.edge_geoms();
        let g = match geoms.as_slice()
        {
            [g] => g,
            _ => return Err(JsError::new("pointsAtParams: one edge only")),
        };
        Ok((0..=n)
            .flat_map(|i| {
                let p = g.point(g.t0 + (g.t1 - g.t0) * i as f64 / n as f64);
                [p.x, p.y, p.z]
            })
            .collect())
    }

    /// Where this edge and another meet: points (flat xyz).
    #[wasm_bindgen(js_name = edgeIntersections)]
    pub fn edge_intersections(&self, other: &KShape, tol: f64) -> R<Vec<f64>>
    {
        let (a, b) = (self.edge()?, other.edge()?);
        Ok(curves::intersections(&a, &b, tol).iter().flat_map(flat).collect())
    }

    /// The plane a wire (or planar face) lies on: `[ox oy oz, nx ny nz, xx xy xz]`; empty when
    /// it is not planar.
    pub fn plane(&self) -> Vec<f64>
    {
        let g = match self.s.shape_type()
        {
            ShapeType::Face => self.s.outer_wire().map(|w| w.edge_geoms()).unwrap_or_default(),
            _ => self.s.edge_geoms(),
        };
        if g.is_empty()
        {
            return vec![];
        }
        match make::wires_plane(std::slice::from_ref(&g), None)
        {
            Ok(p) => vec![
                p.origin.x, p.origin.y, p.origin.z, p.z_dir.x, p.z_dir.y, p.z_dir.z, p.x_dir.x,
                p.x_dir.y, p.x_dir.z,
            ],
            Err(_) => vec![],
        }
    }

    /// A closed planar wire offset by `d` in its plane (outwards when positive), its corners
    /// sharp or rounded. Several wires when the offset splits it.
    #[wasm_bindgen(js_name = offsetWire)]
    pub fn offset_wire(&self, d: f64, sharp: bool) -> R<Vec<KShape>>
    {
        let g = self.s.edge_geoms();
        let pl = make::wires_plane(std::slice::from_ref(&g), None).map_err(err)?;
        let w = ops::offset_wires(&g, &pl, d, sharp).map_err(err)?;
        Ok(w.into_iter().map(|e| KShape::of(Shape::wire(e))).collect())
    }

    //// FACES ////

    /// A face's normal at the point of it nearest `at` (at its middle when `at` is empty).
    #[wasm_bindgen(js_name = normalAt)]
    pub fn normal_at(&self, at: &[f64]) -> R<Vec<f64>>
    {
        let q = if at.len() >= 3 { Some(v3(at)?) } else { None };
        Ok(flat(&self.s.normal_at(q).map_err(err)?))
    }

    /// A face's parameter box `[u0, u1, v0, v1]`.
    #[wasm_bindgen(js_name = uvBounds)]
    pub fn uv_bounds(&self) -> R<Vec<f64>>
    {
        let (a, b, c, d) = self.s.uv_bounds().map_err(err)?;
        Ok(vec![a, b, c, d])
    }

    /// The face's surface point at `(u, v)`.
    #[wasm_bindgen(js_name = pointAtUv)]
    pub fn point_at_uv(&self, u: f64, v: f64) -> R<Vec<f64>>
    {
        Ok(flat(&self.s.face_point_at(u, v).map_err(err)?))
    }

    /// The face's surface parameters `[u, v]` of the point of it nearest `p`.
    #[wasm_bindgen(js_name = uvAt)]
    pub fn uv_at(&self, p: &[f64]) -> R<Vec<f64>>
    {
        let (u, v) = self.s.face_param_at(v3(p)?).map_err(err)?;
        Ok(vec![u, v])
    }

    /// A face's outer wire.
    #[wasm_bindgen(js_name = outerWire)]
    pub fn outer_wire(&self) -> R<KShape>
    {
        Ok(KShape::of(self.s.outer_wire().map_err(err)?))
    }

    /// A face's inner wires (its holes).
    #[wasm_bindgen(js_name = innerWires)]
    pub fn inner_wires(&self) -> R<Vec<KShape>>
    {
        Ok(wrap(self.s.inner_wires().map_err(err)?))
    }

    //// TRANSFORMS ////

    /// The shape under an affine map (12 numbers, row by row of the 3x4 matrix).
    pub fn transformed(&self, m: &[f64]) -> R<KShape>
    {
        Ok(KShape::of(self.s.transformed(&affine(m)?).map_err(err)?))
    }

    //// MODELLING OPERATIONS ////

    /// Faces (this face, or the faces of this shell or compound) swept along a vector into a
    /// solid; an edge or wire into a face or shell.
    pub fn extruded(&self, v: &[f64]) -> R<KShape>
    {
        let v = v3(v)?;
        match self.s.shape_type()
        {
            ShapeType::Edge | ShapeType::Wire =>
            {
                let g = self.s.edge_geoms();
                let curves: Vec<cadrs_kernel::PathCurve> = g.iter().map(ops::path_curve).collect();
                let len = v.norm();
                let r = ext::with_kernel(|k| k.extrude_curves(&curves, v, 0.0, len, 0))
                    .map_err(kerr)?;
                Ok(KShape::of(ext::of_body(r.bodies[0])))
            }
            _ => Ok(KShape::of(ops::extrude(&self.s.faces(), v, 0.0).map_err(err)?)),
        }
    }

    /// Faces revolved `deg` degrees about the axis from `a` to `b`.
    pub fn revolved(&self, deg: f64, a: &[f64], b: &[f64]) -> R<KShape>
    {
        Ok(KShape::of(ops::revolve(&self.s.faces(), deg, v3(a)?, v3(b)?).map_err(err)?))
    }

    /// Faces swept along a path (an edge or wire): a solid, or a shell of the sides only.
    /// `mode`: 'corrected' (minimal twist), 'frenet', or 'fixed' with `binormal`.
    pub fn swept(&self, path: &KShape, solid: bool, mode: &str, binormal: &[f64], round: bool)
    -> R<KShape>
    {
        let m = match mode
        {
            "frenet" => ops::SweepMode::Frenet,
            "fixed" => ops::SweepMode::Fixed(v3(binormal)?),
            _ => ops::SweepMode::Corrected,
        };
        let faces = self.profile_faces()?;
        Ok(KShape::of(ops::sweep(&faces, &path.s.edge_geoms(), solid, m, round).map_err(err)?))
    }

    /// An open profile (an edge or wire) swept along a path into a sheet. `mode` 'fixed' keeps
    /// its orientation in space, any other keeps its angle to the path.
    #[wasm_bindgen(js_name = sweptSurface)]
    pub fn swept_surface(&self, path: &KShape, mode: &str) -> R<KShape>
    {
        let spec = cadrs_kernel::CurveSweepSpec {
            profile: self.s.edge_geoms().iter().map(ops::path_curve).collect(),
            path: path.s.edge_geoms().iter().map(ops::path_curve).collect(),
            frame: if mode == "fixed" { cadrs_kernel::SweepFrame::KeepOrientation } else { cadrs_kernel::SweepFrame::Follow },
            source: 0,
        };
        let r = ext::with_kernel(|k| k.sweep_curves(&spec)).map_err(kerr)?;
        Ok(KShape::of(ext::of_body(r.bodies[0])))
    }

    /// Faces swept along a path while turning `twist` radians.
    #[wasm_bindgen(js_name = sweptTwisted)]
    pub fn swept_twisted(&self, path: &KShape, twist: f64) -> R<KShape>
    {
        let faces = self.profile_faces()?;
        Ok(KShape::of(ops::sweep_twisted(&faces, &path.s.edge_geoms(), twist).map_err(err)?))
    }

    /// Edges of this solid rounded with a radius.
    pub fn filleted(&self, r: f64, edges: Vec<KShape>) -> R<KShape>
    {
        Ok(KShape::of(ops::fillet(&self.s, r, &inner(&edges)).map_err(err)?))
    }

    /// Edges of this solid chamfered (`d2` < 0: the same distance both sides).
    pub fn chamfered(&self, d1: f64, d2: f64, edges: Vec<KShape>) -> R<KShape>
    {
        let d = if d2 > 0.0 { Some(d2) } else { None };
        Ok(KShape::of(ops::chamfer(&self.s, d1, d, &inner(&edges)).map_err(err)?))
    }

    /// A shell of this solid, open at `faces`, its walls `t` thick (outward when positive).
    pub fn hollowed(&self, faces: Vec<KShape>, t: f64, sharp: bool) -> R<KShape>
    {
        Ok(KShape::of(ops::hollow(&self.s, &inner(&faces), t, sharp).map_err(err)?))
    }

    /// The solid with every face moved `d` along its normal (outward when positive).
    #[wasm_bindgen(js_name = offsetSolid)]
    pub fn offset_solid(&self, d: f64, sharp: bool) -> R<KShape>
    {
        let g = self.body()?;
        let spec = cadrs_kernel::OffsetSpec { distance: d, faces: vec![], sharp };
        let r = ext::with_kernel(|k| k.offset(g.id(), &spec)).map_err(kerr)?;
        Ok(KShape::of(ext::of_body(r.bodies[0])))
    }

    /// Faces or a shell made solid: `along` mm along the normals and `against` mm the other way.
    pub fn thickened(&self, along: f64, against: f64, sharp: bool) -> R<KShape>
    {
        let g = self.body()?;
        let spec = cadrs_kernel::ThickenSpec {
            bodies: vec![g.id()],
            faces: vec![],
            profiles: vec![],
            along,
            against,
            sharp,
            source: 0,
        };
        let r = ext::with_kernel(|k| k.thicken_surfaces(&spec)).map_err(kerr)?;
        Ok(KShape::of(ext::of_body(r.bodies[0])))
    }

    /// Faces that continue one another merged.
    pub fn cleaned(&self) -> R<KShape>
    {
        Ok(KShape::of(ops::clean(&self.s).map_err(err)?))
    }

    /// The body made sound: loops, senses, gaps and tolerances fixed.
    pub fn healed(&self) -> R<KShape>
    {
        let g = self.body()?;
        let r = ext::with_kernel(|k| k.heal(g.id(), &[cadrs_kernel::HealOp::Fix { precision: 1e-7, max_tolerance: 1e-3 }])).map_err(kerr)?;
        Ok(KShape::of(ext::of_body(r.bodies[0])))
    }

    /// The body cut in pieces by the plane through `origin` square to `normal`.
    #[wasm_bindgen(js_name = splitByPlane)]
    pub fn split_by_plane(&self, origin: &[f64], normal: &[f64]) -> R<KShape>
    {
        let g = self.body()?;
        let n = v3(normal)?;
        let pl = plane(origin, normal, &[])?;
        let kp = cadrs_kernel::Plane {
            origin: Point3::from(pl.origin),
            x_dir: nalgebra::Unit::new_normalize(pl.x_dir),
            normal: nalgebra::Unit::new_normalize(n),
        };
        let r = ext::with_kernel(|k| k.split(g.id(), &cadrs_kernel::SplitTool::Plane(kp), 0))
            .map_err(kerr)?;
        Ok(KShape::of(ext::of_body(r.bodies[0])))
    }

    /// The curves a plane cuts from the shape's boundary, as polylines: `[n, x y z ..., n, ...]`
    /// (each within `tol` of the exact curve).
    #[wasm_bindgen(js_name = planeSection)]
    pub fn plane_section(&self, origin: &[f64], normal: &[f64], tol: f64) -> R<Vec<f64>>
    {
        let g = self.body()?;
        let (o, n) = (Point3::from(v3(origin)?), v3(normal)?);
        let lines = ext::with_kernel(|k| k.plane_section(g.id(), o, n, tol)).map_err(kerr)?;
        let mut out = Vec::new();
        lines.iter().for_each(|l| {
            out.push(l.len() as f64);
            l.iter().for_each(|p| out.extend([p.x, p.y, p.z]));
        });
        Ok(out)
    }

    /// Where a point is relative to this solid: 1 inside, 0 on its boundary, -1 outside.
    pub fn classify(&self, p: &[f64], tol: f64) -> R<i32>
    {
        let g = self.body()?;
        let q = Point3::from(v3(p)?);
        let c = ext::with_kernel(|k| k.classify(g.id(), q, tol)).map_err(kerr)?;
        Ok(match c
        {
            PointClass::Inside => 1,
            PointClass::OnBoundary => 0,
            PointClass::Outside => -1,
        })
    }

    //// MESH ////

    /// A triangle mesh within `deflection` mm and `angle` radians of the faces.
    pub fn tessellate(&self, deflection: f64, angle: f64) -> R<KMesh>
    {
        let g = self.body()?;
        let q = Tessellation { deflection, angle };
        let m = ext::with_kernel(|k| k.tessellate(g.id(), q)).map_err(kerr)?;
        let mut edge_points = Vec::new();
        let mut edge_starts = Vec::with_capacity(m.edges.len() + 1);
        let mut edge_ids = Vec::with_capacity(m.edges.len());
        m.edges.iter().for_each(|(id, line)| {
            edge_starts.push((edge_points.len() / 3) as u32);
            edge_ids.push(id.0 as u32);
            line.iter().for_each(|p| edge_points.extend([p.x as f32, p.y as f32, p.z as f32]));
        });
        edge_starts.push((edge_points.len() / 3) as u32);
        Ok(KMesh {
            positions: m.positions.iter().flat_map(|p| [p.x as f32, p.y as f32, p.z as f32]).collect(),
            normals: m.normals.iter().flat_map(|n| [n.x as f32, n.y as f32, n.z as f32]).collect(),
            indices: m.indices.iter().flatten().copied().collect(),
            triangle_faces: m.triangle_faces.iter().map(|f| f.0 as u32).collect(),
            edge_points,
            edge_starts,
            edge_ids,
        })
    }
}

impl KShape
{
    /// This shape as one edge's geometry.
    fn edge(&self) -> R<EdgeGeom>
    {
        match self.s.shape_type()
        {
            ShapeType::Edge => self
                .s
                .edge_geoms()
                .into_iter()
                .next()
                .ok_or_else(|| JsError::new("an edge without geometry")),
            _ => fail("this takes an edge"),
        }
    }

    /// The faces a sweep's profile is: the shape's faces, or the face of a closed wire.
    fn profile_faces(&self) -> R<Vec<Shape>>
    {
        match self.s.shape_type()
        {
            ShapeType::Wire | ShapeType::Edge =>
            {
                make::faces_from_wires(&[self.s.edge_geoms()], None).map_err(err)
            }
            _ => Ok(self.s.faces()),
        }
    }

    /// Points that span the shape: its vertices and points along its curved edges.
    fn sample_points(&self) -> R<Vec<V3>>
    {
        let mut p: Vec<V3> = self.s.vertices().iter().map(|v| v.center()).collect();
        self.s.edges().iter().for_each(|e| {
            e.edge_geoms().iter().for_each(|g| {
                if !matches!(g.curve, Curve::Line { .. })
                {
                    p.extend(g.polyline(g.length().max(1e-6) * 1e-3));
                }
            });
        });
        if p.is_empty()
        {
            p.push(self.s.center());
        }
        Ok(p)
    }
}

/// A triangle mesh of a shape, with its edges as polylines.
#[wasm_bindgen]
pub struct KMesh
{
    positions: Vec<f32>,
    normals: Vec<f32>,
    indices: Vec<u32>,
    triangle_faces: Vec<u32>,
    edge_points: Vec<f32>,
    edge_starts: Vec<u32>,
    edge_ids: Vec<u32>,
}

#[wasm_bindgen]
impl KMesh
{
    /// Vertex positions (flat xyz).
    pub fn positions(&self) -> Vec<f32>
    {
        self.positions.clone()
    }

    /// Vertex normals (flat xyz).
    pub fn normals(&self) -> Vec<f32>
    {
        self.normals.clone()
    }

    /// Triangles (three vertex indices each).
    pub fn indices(&self) -> Vec<u32>
    {
        self.indices.clone()
    }

    /// The index of the body face each triangle belongs to.
    #[wasm_bindgen(js_name = triangleFaces)]
    pub fn triangle_faces(&self) -> Vec<u32>
    {
        self.triangle_faces.clone()
    }

    /// The edges' polyline points (flat xyz), one edge after another.
    #[wasm_bindgen(js_name = edgePoints)]
    pub fn edge_points(&self) -> Vec<f32>
    {
        self.edge_points.clone()
    }

    /// Where each edge's points start in `edgePoints` (in points), with the total at the end.
    #[wasm_bindgen(js_name = edgeStarts)]
    pub fn edge_starts(&self) -> Vec<u32>
    {
        self.edge_starts.clone()
    }

    /// The body edge index of each edge polyline.
    #[wasm_bindgen(js_name = edgeIds)]
    pub fn edge_ids(&self) -> Vec<u32>
    {
        self.edge_ids.clone()
    }
}

/// The session's tolerance: points nearer than this are one (mm).
#[wasm_bindgen]
pub fn tolerance() -> f64
{
    cq::tolerances().point
}
