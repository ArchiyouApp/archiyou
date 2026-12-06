//! Curve queries the shape layer does not have: the frame at a point, the feet of
//! perpendiculars from a point, and where two edges meet.

use cadrs_kernel::cadquery::EdgeGeom;
use cadrs_kernel::native::{Curve, P3, V3};

/// `[point, unit tangent, unit principal normal, curvature]` at parameter `t`.
pub fn frame_at(g: &EdgeGeom, t: f64) -> Vec<f64>
{
    let (p, d1, d2) = g.curve.d2(t);
    let speed = d1.norm();
    let tan = if speed > 0.0 { d1 / speed } else { d1 };
    // The part of the second derivative square to the tangent, over speed squared.
    let k = if speed > 0.0 { (d2 - tan * d2.dot(&tan)) / (speed * speed) } else { V3::zeros() };
    let curvature = k.norm();
    let n = if curvature > 1e-14 { k / curvature } else { V3::zeros() };
    vec![p.x, p.y, p.z, tan.x, tan.y, tan.z, n.x, n.y, n.z, curvature]
}

/// The fraction of the edge's length at parameter `t`.
fn fraction(g: &EdgeGeom, t: f64) -> f64
{
    let total = g.length();
    if total > 0.0 { g.curve.length(g.t0, t) / total } else { 0.0 }
}

/// Where the tangent at the edge is square to the line to `q`: `[fraction, x, y, z, ...]`.
pub fn feet(g: &EdgeGeom, q: V3) -> Vec<f64>
{
    let f = |t: f64| {
        let (p, d1, _) = g.curve.d2(t);
        (p.coords - q).dot(&d1)
    };
    let n = samples(g);
    let ts: Vec<f64> = (0..=n).map(|i| g.t0 + (g.t1 - g.t0) * i as f64 / n as f64).collect();
    let mut out = Vec::new();
    let mut push = |t: f64| {
        let p = g.point(t);
        out.extend([fraction(g, t), p.x, p.y, p.z]);
    };
    ts.windows(2).for_each(|w| {
        let (a, b) = (f(w[0]), f(w[1]));
        if a == 0.0
        {
            push(w[0]);
        }
        else if a * b < 0.0
        {
            // Bisection: the sign change holds one root.
            let (mut lo, mut hi, mut flo) = (w[0], w[1], a);
            (0..80).for_each(|_| {
                let mid = 0.5 * (lo + hi);
                let fm = f(mid);
                if flo * fm <= 0.0
                {
                    hi = mid;
                }
                else
                {
                    lo = mid;
                    flo = fm;
                }
            });
            push(0.5 * (lo + hi));
        }
    });
    if f(g.t1) == 0.0
    {
        push(g.t1);
    }
    out
}

/// How many pieces to cut an edge in for a search along it.
fn samples(g: &EdgeGeom) -> usize
{
    match &g.curve
    {
        Curve::Line { .. } => 1,
        Curve::Circle { .. } | Curve::Ellipse { .. } =>
        {
            (((g.t1 - g.t0) / 0.05).ceil() as usize).clamp(8, 256)
        }
        Curve::Nurbs(n) => (n.cps.len() * 16).clamp(32, 1024),
    }
}

/// The points of both lines nearest each other, as parameters along the segments (0..1).
fn segment_closest(a0: V3, a1: V3, b0: V3, b1: V3) -> (f64, f64)
{
    let (u, v, w) = (a1 - a0, b1 - b0, a0 - b0);
    let (a, b, c, d, e) = (u.dot(&u), u.dot(&v), v.dot(&v), u.dot(&w), v.dot(&w));
    let den = a * c - b * b;
    let mut s = if den > 1e-30 { ((b * e - c * d) / den).clamp(0.0, 1.0) } else { 0.0 };
    let mut t = if c > 1e-30 { ((b * s + e) / c).clamp(0.0, 1.0) } else { 0.0 };
    // One more pass each way: the clamping of one moves the other's optimum.
    if a > 1e-30
    {
        s = ((b * t - d) / a).clamp(0.0, 1.0);
    }
    if c > 1e-30
    {
        t = ((b * s + e) / c).clamp(0.0, 1.0);
    }
    (s, t)
}

/// Where two edges meet (within `tol`): each crossing or touching point once.
pub fn intersections(a: &EdgeGeom, b: &EdgeGeom, tol: f64) -> Vec<V3>
{
    let tol = tol.max(1e-9);
    let (na, nb) = (samples(a), samples(b));
    let ta: Vec<f64> = (0..=na).map(|i| a.t0 + (a.t1 - a.t0) * i as f64 / na as f64).collect();
    let tb: Vec<f64> = (0..=nb).map(|i| b.t0 + (b.t1 - b.t0) * i as f64 / nb as f64).collect();
    let pa: Vec<V3> = ta.iter().map(|&t| a.point(t)).collect();
    let pb: Vec<V3> = tb.iter().map(|&t| b.point(t)).collect();
    // How far a chord can be from its curve: candidates are segment pairs nearer than that.
    let sag = |g: &EdgeGeom, ts: &[f64], ps: &[V3]| {
        ts.windows(2)
            .zip(ps.windows(2))
            .map(|(t, p)| (g.point(0.5 * (t[0] + t[1])) - (p[0] + p[1]) * 0.5).norm())
            .fold(0.0, f64::max)
    };
    let slack = sag(a, &ta, &pa) + sag(b, &tb, &pb) + tol;
    let mut found: Vec<V3> = Vec::new();
    (0..na).for_each(|i| {
        (0..nb).for_each(|j| {
            let (s, t) = segment_closest(pa[i], pa[i + 1], pb[j], pb[j + 1]);
            let qa = pa[i] + (pa[i + 1] - pa[i]) * s;
            let qb = pb[j] + (pb[j + 1] - pb[j]) * t;
            if (qa - qb).norm() > slack
            {
                return;
            }
            // Refine on the exact curves: project each onto the other in turn.
            let mut u = ta[i] + (ta[i + 1] - ta[i]) * s;
            let mut v = tb[j] + (tb[j + 1] - tb[j]) * t;
            (0..40).for_each(|_| {
                v = b.curve.closest(&P3::from(a.point(u)), b.t0, b.t1).clamp(b.t0, b.t1);
                u = a.curve.closest(&P3::from(b.point(v)), a.t0, a.t1).clamp(a.t0, a.t1);
            });
            let (p, q) = (a.point(u), b.point(v));
            if (p - q).norm() <= tol && !found.iter().any(|f| (f - p).norm() <= tol * 4.0)
            {
                found.push((p + q) * 0.5);
            }
        });
    });
    found
}
