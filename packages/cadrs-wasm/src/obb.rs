//! A tight oriented bounding box of points.

use cadrs_kernel::native::V3;
use nalgebra::Matrix3;

/// The box of points along three axes: `(centre, half sizes, volume)`.
fn along(points: &[V3], axes: &[V3; 3]) -> (V3, V3, f64)
{
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    points.iter().for_each(|p| {
        (0..3).for_each(|k| {
            let d = p.dot(&axes[k]);
            lo[k] = lo[k].min(d);
            hi[k] = hi[k].max(d);
        });
    });
    let mid = |k: usize| 0.5 * (lo[k] + hi[k]);
    let half = V3::new(0.5 * (hi[0] - lo[0]), 0.5 * (hi[1] - lo[1]), 0.5 * (hi[2] - lo[2]));
    let center = axes[0] * mid(0) + axes[1] * mid(1) + axes[2] * mid(2);
    (center, half, half.x * half.y * half.z)
}

/// `[cx cy cz, xx xy xz, yx yy yz, zx zy zz, hx hy hz]`: the smaller of the world-aligned box
/// and the box along the points' principal axes (the world's on a tie, so a box-like shape
/// keeps the world's axes).
pub fn of_points(points: &[V3]) -> Vec<f64>
{
    let world = [V3::x(), V3::y(), V3::z()];
    let n = points.len().max(1) as f64;
    let mean = points.iter().fold(V3::zeros(), |s, p| s + p) / n;
    let cov = points.iter().fold(Matrix3::zeros(), |m, p| {
        let d = p - mean;
        m + d * d.transpose()
    });
    let eig = cov.symmetric_eigen();
    let mut order = [0usize, 1, 2];
    order.sort_by(|&a, &b| eig.eigenvalues[b].total_cmp(&eig.eigenvalues[a]));
    let x: V3 = eig.eigenvectors.column(order[0]).into_owned();
    let y0: V3 = eig.eigenvectors.column(order[1]).into_owned();
    let z = x.cross(&y0);
    let principal = if x.norm() > 0.5 && z.norm() > 0.5
    {
        let z = z.normalize();
        [x.normalize(), z.cross(&x).normalize(), z]
    }
    else
    {
        world
    };
    let (wc, wh, wv) = along(points, &world);
    let (pc, ph, pv) = along(points, &principal);
    // A flat or straight set has no volume either way: compare the next measure down too.
    let size = |h: &V3, v: f64| (v, h.x * h.y + h.y * h.z + h.x * h.z, h.x + h.y + h.z);
    let (ws, ps) = (size(&wh, wv), size(&ph, pv));
    let scale = (wh.x + wh.y + wh.z).max(1e-12);
    let better = if ws.0 > 1e-9 * scale.powi(3) || ps.0 > 1e-9 * scale.powi(3)
    {
        ps.0 < ws.0 * (1.0 - 1e-6)
    }
    else if ws.1 > 1e-9 * scale.powi(2) || ps.1 > 1e-9 * scale.powi(2)
    {
        ps.1 < ws.1 * (1.0 - 1e-6)
    }
    else
    {
        ps.2 < ws.2 * (1.0 - 1e-6)
    };
    let (c, axes, h) = if better { (pc, principal, ph) } else { (wc, world, wh) };
    vec![
        c.x, c.y, c.z, axes[0].x, axes[0].y, axes[0].z, axes[1].x, axes[1].y, axes[1].z,
        axes[2].x, axes[2].y, axes[2].z, h.x, h.y, h.z,
    ]
}
