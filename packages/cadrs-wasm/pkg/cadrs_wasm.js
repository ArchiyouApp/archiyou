/* @ts-self-types="./cadrs_wasm.d.ts" */

/**
 * A triangle mesh of a shape, with its edges as polylines.
 */
export class KMesh {
    static __wrap(ptr) {
        const obj = Object.create(KMesh.prototype);
        obj.__wbg_ptr = ptr;
        KMeshFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        KMeshFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_kmesh_free(ptr, 0);
    }
    /**
     * The body edge index of each edge polyline.
     * @returns {Uint32Array}
     */
    edgeIds() {
        const ret = wasm.kmesh_edgeIds(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * The edges' polyline points (flat xyz), one edge after another.
     * @returns {Float32Array}
     */
    edgePoints() {
        const ret = wasm.kmesh_edgePoints(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Where each edge's points start in `edgePoints` (in points), with the total at the end.
     * @returns {Uint32Array}
     */
    edgeStarts() {
        const ret = wasm.kmesh_edgeStarts(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Triangles (three vertex indices each).
     * @returns {Uint32Array}
     */
    indices() {
        const ret = wasm.kmesh_indices(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Vertex normals (flat xyz).
     * @returns {Float32Array}
     */
    normals() {
        const ret = wasm.kmesh_normals(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Vertex positions (flat xyz).
     * @returns {Float32Array}
     */
    positions() {
        const ret = wasm.kmesh_positions(this.__wbg_ptr);
        var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * The index of the body face each triangle belongs to.
     * @returns {Uint32Array}
     */
    triangleFaces() {
        const ret = wasm.kmesh_triangleFaces(this.__wbg_ptr);
        var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
}
if (Symbol.dispose) KMesh.prototype[Symbol.dispose] = KMesh.prototype.free;

/**
 * One shape of the kernel.
 */
export class KShape {
    static __wrap(ptr) {
        const obj = Object.create(KShape.prototype);
        obj.__wbg_ptr = ptr;
        KShapeFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    static __unwrap(jsValue) {
        if (!(jsValue instanceof KShape)) {
            return 0;
        }
        return jsValue.__destroy_into_raw();
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        KShapeFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_kshape_free(ptr, 0);
    }
    /**
     * The faces' total area.
     * @returns {number}
     */
    area() {
        const ret = wasm.kshape_area(this.__wbg_ptr);
        return ret;
    }
    /**
     * `[minx, miny, minz, maxx, maxy, maxz]` of the exact geometry.
     * @returns {Float64Array}
     */
    bbox() {
        const ret = wasm.kshape_bbox(this.__wbg_ptr);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * The centre of mass.
     * @returns {Float64Array}
     */
    center() {
        const ret = wasm.kshape_center(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Edges of this solid chamfered (`d2` < 0: the same distance both sides).
     * @param {number} d1
     * @param {number} d2
     * @param {KShape[]} edges
     * @returns {KShape}
     */
    chamfered(d1, d2, edges) {
        const val2 = +d1;
        const val3 = +d2;
        const ptr0 = passArrayJsValueToWasm0(edges, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_chamfered(this.__wbg_ptr, val2, val3, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * A compound's members; the shape itself otherwise.
     * @returns {KShape[]}
     */
    children() {
        const ret = wasm.kshape_children(this.__wbg_ptr);
        var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * A circular edge's `[cx cy cz, nx ny nz, r]`; empty when it is not one.
     * @returns {Float64Array}
     */
    circle() {
        const ret = wasm.kshape_circle(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Where a point is relative to this solid: 1 inside, 0 on its boundary, -1 outside.
     * @param {Float64Array | number[]} p
     * @param {number} tol
     * @returns {number}
     */
    classify(p, tol) {
        const val2 = +tol;
        const ptr0 = passArrayF64ToWasm0(p, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_classify(this.__wbg_ptr, ptr0, len0, val2);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0];
    }
    /**
     * Faces that continue one another merged.
     * @returns {KShape}
     */
    cleaned() {
        const ret = wasm.kshape_cleaned(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * Whether an edge or wire ends where it starts (a shell: is closed).
     * @returns {boolean}
     */
    closed() {
        const ret = wasm.kshape_closed(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * The fraction (0..1) of an edge's length nearest a point, and that point: `[f, x, y, z]`.
     * @param {Float64Array | number[]} p
     * @returns {Float64Array}
     */
    closestOnEdge(p) {
        const ptr0 = passArrayF64ToWasm0(p, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_closestOnEdge(this.__wbg_ptr, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v2;
    }
    /**
     * Another handle of the same shape.
     * @returns {KShape}
     */
    copy() {
        const ret = wasm.kshape_copy(this.__wbg_ptr);
        return KShape.__wrap(ret);
    }
    /**
     * An edge's curve at a fraction of its length: `[px py pz, tx ty tz (unit tangent),
     * nx ny nz (unit principal normal, zero where straight), curvature]`.
     * @param {number} fraction
     * @returns {Float64Array}
     */
    curveAt(fraction) {
        const ret = wasm.kshape_curveAt(this.__wbg_ptr, fraction);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Where this edge and another meet: points (flat xyz).
     * @param {KShape} other
     * @param {number} tol
     * @returns {Float64Array}
     */
    edgeIntersections(other, tol) {
        _assertClass(other, KShape);
        const ret = wasm.kshape_edgeIntersections(this.__wbg_ptr, other.__wbg_ptr, tol);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * The end point of an edge or wire.
     * @returns {Float64Array}
     */
    end() {
        const ret = wasm.kshape_end(this.__wbg_ptr);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Faces (this face, or the faces of this shell or compound) swept along a vector into a
     * solid; an edge or wire into a face or shell.
     * @param {Float64Array | number[]} v
     * @returns {KShape}
     */
    extruded(v) {
        const ptr0 = passArrayF64ToWasm0(v, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_extruded(this.__wbg_ptr, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * Edges of this solid rounded with a radius.
     * @param {number} r
     * @param {KShape[]} edges
     * @returns {KShape}
     */
    filleted(r, edges) {
        const val2 = +r;
        const ptr0 = passArrayJsValueToWasm0(edges, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_filleted(this.__wbg_ptr, val2, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * Its geometric kind: 'LINE', 'CIRCLE', 'ELLIPSE', 'BSPLINE', 'PLANE', 'CYLINDER', ...
     * @returns {string}
     */
    geomType() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.kshape_geomType(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * The body made sound: loops, senses, gaps and tolerances fixed.
     * @returns {KShape}
     */
    healed() {
        const ret = wasm.kshape_healed(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * A shell of this solid, open at `faces`, its walls `t` thick (outward when positive).
     * @param {KShape[]} faces
     * @param {number} t
     * @param {boolean} sharp
     * @returns {KShape}
     */
    hollowed(faces, t, sharp) {
        const val2 = +t;
        const val3 = +sharp;
        const ptr0 = passArrayJsValueToWasm0(faces, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_hollowed(this.__wbg_ptr, ptr0, len0, val2, val3);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * A face's inner wires (its holes).
     * @returns {KShape[]}
     */
    innerWires() {
        const ret = wasm.kshape_innerWires(this.__wbg_ptr);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * Whether the other is the same (sub)shape.
     * @param {KShape} o
     * @returns {boolean}
     */
    isSame(o) {
        _assertClass(o, KShape);
        const ret = wasm.kshape_isSame(this.__wbg_ptr, o.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * An identity that two handles of the same (sub)shape share.
     * @returns {string}
     */
    key() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.kshape_key(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * An edge's or wire's length.
     * @returns {number}
     */
    length() {
        const ret = wasm.kshape_length(this.__wbg_ptr);
        return ret;
    }
    /**
     * The solids and sheets it is made of, compounds opened.
     * @returns {KShape[]}
     */
    members() {
        const ret = wasm.kshape_members(this.__wbg_ptr);
        var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * A face's normal at the point of it nearest `at` (at its middle when `at` is empty).
     * @param {Float64Array | number[]} at
     * @returns {Float64Array}
     */
    normalAt(at) {
        const ptr0 = passArrayF64ToWasm0(at, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_normalAt(this.__wbg_ptr, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v2;
    }
    /**
     * A tight oriented box: `[cx cy cz, xx xy xz, yx yy yz, zx zy zz, hx hy hz]` (centre, the
     * three unit axes, the half sizes along them).
     * @returns {Float64Array}
     */
    obbox() {
        const ret = wasm.kshape_obbox(this.__wbg_ptr);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * The solid with every face moved `d` along its normal (outward when positive).
     * @param {number} d
     * @param {boolean} sharp
     * @returns {KShape}
     */
    offsetSolid(d, sharp) {
        const ret = wasm.kshape_offsetSolid(this.__wbg_ptr, d, sharp);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * A closed planar wire offset by `d` in its plane (outwards when positive), its corners
     * sharp or rounded. Several wires when the offset splits it.
     * @param {number} d
     * @param {boolean} sharp
     * @returns {KShape[]}
     */
    offsetWire(d, sharp) {
        const ret = wasm.kshape_offsetWire(this.__wbg_ptr, d, sharp);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v1;
    }
    /**
     * A face's outer wire.
     * @returns {KShape}
     */
    outerWire() {
        const ret = wasm.kshape_outerWire(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * The feet of perpendiculars from a point on an edge's curve, as fractions of its length
     * with their points: `[f, x, y, z, ...]`.
     * @param {Float64Array | number[]} p
     * @returns {Float64Array}
     */
    perpendicularFeet(p) {
        const ptr0 = passArrayF64ToWasm0(p, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_perpendicularFeet(this.__wbg_ptr, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v2;
    }
    /**
     * The curves a plane cuts from the shape's boundary, as polylines: `[n, x y z ..., n, ...]`
     * (each within `tol` of the exact curve).
     * @param {Float64Array | number[]} origin
     * @param {Float64Array | number[]} normal
     * @param {number} tol
     * @returns {Float64Array}
     */
    planeSection(origin, normal, tol) {
        const val3 = +tol;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArrayF64ToWasm0(origin, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(normal, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
            throw e;
        }
        const ret = wasm.kshape_planeSection(this.__wbg_ptr, ptr0, len0, ptr1, len1, val3);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v4 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v4;
    }
    /**
     * The plane a wire (or planar face) lies on: `[ox oy oz, nx ny nz, xx xy xz]`; empty when
     * it is not planar.
     * @returns {Float64Array}
     */
    plane() {
        const ret = wasm.kshape_plane(this.__wbg_ptr);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * The face's surface point at `(u, v)`.
     * @param {number} u
     * @param {number} v
     * @returns {Float64Array}
     */
    pointAtUv(u, v) {
        const ret = wasm.kshape_pointAtUv(this.__wbg_ptr, u, v);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * The point at a fraction (0..1) of the length of an edge or wire.
     * @param {number} fraction
     * @returns {Float64Array}
     */
    pointAt(fraction) {
        const ret = wasm.kshape_pointAt(this.__wbg_ptr, fraction);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * `n + 1` points evenly along the length of an edge or wire.
     * @param {number} n
     * @returns {Float64Array}
     */
    pointsAlong(n) {
        const ret = wasm.kshape_pointsAlong(this.__wbg_ptr, n);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * `n + 1` points along an edge at even steps of its curve's parameter. Much cheaper than
     * `pointsAlong()`, which measures the length up to every point: these are as even along
     * the edge as its parametrization (nearly so for a spline through points).
     * @param {number} n
     * @returns {Float64Array}
     */
    pointsAtParams(n) {
        const ret = wasm.kshape_pointsAtParams(this.__wbg_ptr, n);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Points along an edge or wire within `deflection` of it (flat xyz).
     * @param {number} deflection
     * @returns {Float64Array}
     */
    polyline(deflection) {
        const ret = wasm.kshape_polyline(this.__wbg_ptr, deflection);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * An edge or wire run the other way; faces turned round (their normals the other way).
     * @returns {KShape}
     */
    reversed() {
        const ret = wasm.kshape_reversed(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * Faces revolved `deg` degrees about the axis from `a` to `b`.
     * @param {number} deg
     * @param {Float64Array | number[]} a
     * @param {Float64Array | number[]} b
     * @returns {KShape}
     */
    revolved(deg, a, b) {
        const val3 = +deg;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArrayF64ToWasm0(a, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(b, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
            throw e;
        }
        const ret = wasm.kshape_revolved(this.__wbg_ptr, val3, ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * Its kind: 'Vertex', 'Edge', 'Wire', 'Face', 'Shell', 'Solid' or 'Compound'.
     * @returns {string}
     */
    shapeType() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.kshape_shapeType(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * The body cut in pieces by the plane through `origin` square to `normal`.
     * @param {Float64Array | number[]} origin
     * @param {Float64Array | number[]} normal
     * @returns {KShape}
     */
    splitByPlane(origin, normal) {
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArrayF64ToWasm0(origin, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(normal, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
            throw e;
        }
        const ret = wasm.kshape_splitByPlane(this.__wbg_ptr, ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * The start point of an edge or wire.
     * @returns {Float64Array}
     */
    start() {
        const ret = wasm.kshape_start(this.__wbg_ptr);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * The sub-shapes of a kind, each once.
     * @param {string} of
     * @returns {KShape[]}
     */
    subShapes(of) {
        const ptr0 = passStringToWasm0(of, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_subShapes(this.__wbg_ptr, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayJsValueFromWasm0(ret[0], ret[1]);
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v2;
    }
    /**
     * An open profile (an edge or wire) swept along a path into a sheet. `mode` 'fixed' keeps
     * its orientation in space, any other keeps its angle to the path.
     * @param {KShape} path
     * @param {string} mode
     * @returns {KShape}
     */
    sweptSurface(path, mode) {
        _assertClass(path, KShape);
        const ptr0 = passStringToWasm0(mode, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_sweptSurface(this.__wbg_ptr, path.__wbg_ptr, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * Faces swept along a path while turning `twist` radians.
     * @param {KShape} path
     * @param {number} twist
     * @returns {KShape}
     */
    sweptTwisted(path, twist) {
        _assertClass(path, KShape);
        const ret = wasm.kshape_sweptTwisted(this.__wbg_ptr, path.__wbg_ptr, twist);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * Faces swept along a path (an edge or wire): a solid, or a shell of the sides only.
     * `mode`: 'corrected' (minimal twist), 'frenet', or 'fixed' with `binormal`.
     * @param {KShape} path
     * @param {boolean} solid
     * @param {string} mode
     * @param {Float64Array | number[]} binormal
     * @param {boolean} round
     * @returns {KShape}
     */
    swept(path, solid, mode, binormal, round) {
        _assertClass(path, KShape);
        const val3 = +solid;
        const val4 = +round;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passStringToWasm0(mode, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(binormal, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.kshape_swept(this.__wbg_ptr, path.__wbg_ptr, val3, ptr0, len0, ptr1, len1, val4);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * The unit tangent at a fraction (0..1) of the length of an edge or wire.
     * @param {number} fraction
     * @returns {Float64Array}
     */
    tangentAt(fraction) {
        const ret = wasm.kshape_tangentAt(this.__wbg_ptr, fraction);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * A triangle mesh within `deflection` mm and `angle` radians of the faces.
     * @param {number} deflection
     * @param {number} angle
     * @returns {KMesh}
     */
    tessellate(deflection, angle) {
        const ret = wasm.kshape_tessellate(this.__wbg_ptr, deflection, angle);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KMesh.__wrap(ret[0]);
    }
    /**
     * Faces or a shell made solid: `along` mm along the normals and `against` mm the other way.
     * @param {number} along
     * @param {number} against
     * @param {boolean} sharp
     * @returns {KShape}
     */
    thickened(along, against, sharp) {
        const ret = wasm.kshape_thickened(this.__wbg_ptr, along, against, sharp);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * The shape under an affine map (12 numbers, row by row of the 3x4 matrix).
     * @param {Float64Array | number[]} m
     * @returns {KShape}
     */
    transformed(m) {
        const ptr0 = passArrayF64ToWasm0(m, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_transformed(this.__wbg_ptr, ptr0, len0);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * The edge's curve between two fractions of its length (outside 0..1 extends a line or
     * an arc along its own curve).
     * @param {number} from
     * @param {number} to
     * @returns {KShape}
     */
    trimmed(from, to) {
        const ret = wasm.kshape_trimmed(this.__wbg_ptr, from, to);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return KShape.__wrap(ret[0]);
    }
    /**
     * The face's surface parameters `[u, v]` of the point of it nearest `p`.
     * @param {Float64Array | number[]} p
     * @returns {Float64Array}
     */
    uvAt(p) {
        const ptr0 = passArrayF64ToWasm0(p, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.kshape_uvAt(this.__wbg_ptr, ptr0, len0);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v2;
    }
    /**
     * A face's parameter box `[u0, u1, v0, v1]`.
     * @returns {Float64Array}
     */
    uvBounds() {
        const ret = wasm.kshape_uvBounds(this.__wbg_ptr);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * Whether the kernel's check passes.
     * @returns {boolean}
     */
    valid() {
        const ret = wasm.kshape_valid(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * The volume (0 for what has none).
     * @returns {number}
     */
    volume() {
        const ret = wasm.kshape_volume(this.__wbg_ptr);
        return ret;
    }
}
if (Symbol.dispose) KShape.prototype[Symbol.dispose] = KShape.prototype.free;

/**
 * The box enclosing shapes: `[minx, miny, minz, maxx, maxy, maxz]`.
 * @param {KShape[]} shapes
 * @returns {Float64Array}
 */
export function bounds(shapes) {
    const ptr0 = passArrayJsValueToWasm0(shapes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.bounds(ptr0, len0);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v2;
}

/**
 * The wires edges chain into end to end (within `tol`, the kernel's own when 0).
 * @param {KShape[]} edges
 * @param {number} tol
 * @returns {KShape[]}
 */
export function chainEdges(edges, tol) {
    const val2 = +tol;
    const ptr0 = passArrayJsValueToWasm0(edges, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.chainEdges(ptr0, len0, val2);
    var v3 = getArrayJsValueFromWasm0(ret[0], ret[1]);
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v3;
}

/**
 * What `a` and the tools share.
 * @param {KShape} a
 * @param {KShape[]} tools
 * @returns {KShape}
 */
export function common(a, tools) {
    _assertClass(a, KShape);
    const ptr0 = passArrayJsValueToWasm0(tools, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.common(a.__wbg_ptr, ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * `a` without the tools.
 * @param {KShape} a
 * @param {KShape[]} tools
 * @returns {KShape}
 */
export function cut(a, tools) {
    _assertClass(a, KShape);
    const ptr0 = passArrayJsValueToWasm0(tools, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.cut(a.__wbg_ptr, ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * The minimum distance between two shapes: `[distance, ax, ay, az, bx, by, bz]`.
 * @param {KShape} a
 * @param {KShape} b
 * @returns {Float64Array}
 */
export function distance(a, b) {
    _assertClass(a, KShape);
    _assertClass(b, KShape);
    const ret = wasm.distance(a.__wbg_ptr, b.__wbg_ptr);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v1;
}

/**
 * The shapes in OCCT's BRep text format (what a FreeCAD document holds).
 * @param {KShape[]} shapes
 * @returns {string}
 */
export function exportBrep(shapes) {
    let deferred3_0;
    let deferred3_1;
    try {
        const ptr0 = passArrayJsValueToWasm0(shapes, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.exportBrep(ptr0, len0);
        var ptr2 = ret[0];
        var len2 = ret[1];
        if (ret[3]) {
            ptr2 = 0; len2 = 0;
            throw takeFromExternrefTable0(ret[2]);
        }
        deferred3_0 = ptr2;
        deferred3_1 = len2;
        return getStringFromWasm0(ptr2, len2);
    } finally {
        wasm.__wbindgen_free(deferred3_0, deferred3_1, 1);
    }
}

/**
 * Shapes as one STEP file.
 * @param {KShape[]} shapes
 * @returns {Uint8Array}
 */
export function exportStep(shapes) {
    const ptr0 = passArrayJsValueToWasm0(shapes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.exportStep(ptr0, len0);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v2;
}

/**
 * Shapes as one binary STL file.
 * @param {KShape[]} shapes
 * @returns {Uint8Array}
 */
export function exportStl(shapes) {
    const ptr0 = passArrayJsValueToWasm0(shapes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.exportStl(ptr0, len0);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v2;
}

/**
 * The union of `a` and the others.
 * @param {KShape} a
 * @param {KShape[]} others
 * @returns {KShape}
 */
export function fuse(a, others) {
    _assertClass(a, KShape);
    const ptr0 = passArrayJsValueToWasm0(others, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.fuse(a.__wbg_ptr, ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A shape read from OCCT's BRep text format.
 * @param {string} text
 * @returns {KShape}
 */
export function importBrep(text) {
    const ptr0 = passStringToWasm0(text, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.importBrep(ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A STEP file's shapes (a compound when there are several).
 * @param {Uint8Array | number[]} bytes
 * @returns {KShape}
 */
export function importStep(bytes) {
    const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.importStep(ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * The kernel's name and the commit this build binds.
 * @returns {string}
 */
export function kernelInfo() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.kernelInfo();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

/**
 * A loft through wires (and points given as vertices), ruled or smooth.
 * @param {KShape[]} sections
 * @param {boolean} ruled
 * @returns {KShape}
 */
export function loft(sections, ruled) {
    const val2 = +ruled;
    const ptr0 = passArrayJsValueToWasm0(sections, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.loft(ptr0, len0, val2);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * The surface through sections that may be open wires (vertices as points at the ends),
 * without end faces: ruled (straight between each pair of sections) or smooth.
 * @param {KShape[]} sections
 * @param {boolean} ruled
 * @returns {KShape}
 */
export function loftShell(sections, ruled) {
    const val2 = +ruled;
    const ptr0 = passArrayJsValueToWasm0(sections, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.loftShell(ptr0, len0, val2);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * The arc from `a` through `m` to `b`.
 * @param {Float64Array | number[]} a
 * @param {Float64Array | number[]} m
 * @param {Float64Array | number[]} b
 * @returns {KShape}
 */
export function makeArc(a, m, b) {
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF64ToWasm0(a, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(m, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF64ToWasm0(b, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.makeArc(ptr0, len0, ptr1, len1, ptr2, len2);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A Bézier curve of control points, rational when `weights` has one for each.
 * @param {Float64Array | number[]} points
 * @param {Float64Array | number[]} weights
 * @returns {KShape}
 */
export function makeBezier(points, weights) {
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(points, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(weights, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.makeBezier(ptr0, len0, ptr1, len1);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A box of sizes `l, w, h` with its corner at `corner`.
 * @param {number} l
 * @param {number} w
 * @param {number} h
 * @param {Float64Array | number[]} corner
 * @returns {KShape}
 */
export function makeBox(l, w, h, corner) {
    const val2 = +l;
    const val3 = +w;
    const val4 = +h;
    const ptr0 = passArrayF64ToWasm0(corner, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makeBox(val2, val3, val4, ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A circle or arc of it about `center` square to `normal`, from `a1` to `a2` degrees.
 * @param {number} radius
 * @param {Float64Array | number[]} center
 * @param {Float64Array | number[]} normal
 * @param {number} a1
 * @param {number} a2
 * @returns {KShape}
 */
export function makeCircle(radius, center, normal, a1, a2) {
    const val3 = +radius;
    const val4 = +a1;
    const val5 = +a2;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(center, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(normal, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.makeCircle(val3, ptr0, len0, ptr1, len1, val4, val5);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * Shapes together.
 * @param {KShape[]} shapes
 * @returns {KShape}
 */
export function makeCompound(shapes) {
    const ptr0 = passArrayJsValueToWasm0(shapes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makeCompound(ptr0, len0);
    return KShape.__wrap(ret);
}

/**
 * A cone (frustum) from `base` along `dir`.
 * @param {number} r1
 * @param {number} r2
 * @param {number} h
 * @param {Float64Array | number[]} base
 * @param {Float64Array | number[]} dir
 * @param {number} angle
 * @returns {KShape}
 */
export function makeCone(r1, r2, h, base, dir, angle) {
    const val3 = +r1;
    const val4 = +r2;
    const val5 = +h;
    const val6 = +angle;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(base, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(dir, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.makeCone(val3, val4, val5, ptr0, len0, ptr1, len1, val6);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A cylinder from `base` along `dir`.
 * @param {number} r
 * @param {number} h
 * @param {Float64Array | number[]} base
 * @param {Float64Array | number[]} dir
 * @param {number} angle
 * @returns {KShape}
 */
export function makeCylinder(r, h, base, dir, angle) {
    const val3 = +r;
    const val4 = +h;
    const val5 = +angle;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(base, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(dir, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.makeCylinder(val3, val4, ptr0, len0, ptr1, len1, val5);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A planar face of an outer wire and holes (on the wires' own plane).
 * @param {KShape} outer
 * @param {KShape[]} holes
 * @returns {KShape}
 */
export function makeFace(outer, holes) {
    _assertClass(outer, KShape);
    const ptr0 = passArrayJsValueToWasm0(holes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makeFace(outer.__wbg_ptr, ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * Faces from closed wires: a wire inside another is a hole in it.
 * @param {KShape[]} wires
 * @returns {KShape[]}
 */
export function makeFaces(wires) {
    const ptr0 = passArrayJsValueToWasm0(wires, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makeFaces(ptr0, len0);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v2 = getArrayJsValueFromWasm0(ret[0], ret[1]);
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v2;
}

/**
 * A surface filling a closed chain of edges (planar, or a Coons patch of three or four).
 * @param {KShape} wire
 * @returns {KShape}
 */
export function makeFilledFace(wire) {
    _assertClass(wire, KShape);
    const ret = wasm.makeFilledFace(wire.__wbg_ptr);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A helix as a wire.
 * @param {number} pitch
 * @param {number} height
 * @param {number} radius
 * @param {Float64Array | number[]} center
 * @param {Float64Array | number[]} dir
 * @param {number} cone_angle
 * @param {boolean} lefthand
 * @returns {KShape}
 */
export function makeHelix(pitch, height, radius, center, dir, cone_angle, lefthand) {
    const val3 = +pitch;
    const val4 = +height;
    const val5 = +radius;
    const val6 = +cone_angle;
    const val7 = +lefthand;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(center, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(dir, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.makeHelix(val3, val4, val5, ptr0, len0, ptr1, len1, val6, val7);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * The straight edge from `a` to `b`.
 * @param {Float64Array | number[]} a
 * @param {Float64Array | number[]} b
 * @returns {KShape}
 */
export function makeLine(a, b) {
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(a, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(b, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.makeLine(ptr0, len0, ptr1, len1);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A B-spline curve by its degree, knots and control points (weights optional).
 * @param {number} degree
 * @param {Float64Array | number[]} knots
 * @param {Float64Array | number[]} points
 * @param {Float64Array | number[]} weights
 * @returns {KShape}
 */
export function makeNurbs(degree, knots, points, weights) {
    const val4 = +degree;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayF64ToWasm0(knots, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(points, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF64ToWasm0(weights, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.makeNurbs(val4, ptr0, len0, ptr1, len1, ptr2, len2);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * Segments between consecutive points.
 * @param {Float64Array | number[]} points
 * @param {boolean} close
 * @returns {KShape}
 */
export function makePolygon(points, close) {
    const val2 = +close;
    const ptr0 = passArrayF64ToWasm0(points, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makePolygon(ptr0, len0, val2);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * Faces sewn at their edges into a shell.
 * @param {KShape[]} faces
 * @returns {KShape}
 */
export function makeShell(faces) {
    const ptr0 = passArrayJsValueToWasm0(faces, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makeShell(ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * The solid a closed shell bounds.
 * @param {KShape} shell
 * @returns {KShape}
 */
export function makeSolid(shell) {
    _assertClass(shell, KShape);
    const ret = wasm.makeSolid(shell.__wbg_ptr);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A sphere about `center`.
 * @param {number} r
 * @param {Float64Array | number[]} center
 * @returns {KShape}
 */
export function makeSphere(r, center) {
    const val2 = +r;
    const ptr0 = passArrayF64ToWasm0(center, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makeSphere(val2, ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * The cubic spline through points (flat xyz).
 * @param {Float64Array | number[]} points
 * @param {boolean} periodic
 * @returns {KShape}
 */
export function makeSpline(points, periodic) {
    const val2 = +periodic;
    const ptr0 = passArrayF64ToWasm0(points, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makeSpline(ptr0, len0, val2);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A B-spline within `tol` of the points.
 * @param {Float64Array | number[]} points
 * @param {number} tol
 * @returns {KShape}
 */
export function makeSplineApprox(points, tol) {
    const val2 = +tol;
    const ptr0 = passArrayF64ToWasm0(points, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makeSplineApprox(ptr0, len0, val2);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A string's glyph outlines as closed wires in the XY plane (`font`: a font file's bytes).
 * @param {Uint8Array | number[]} font
 * @param {string} text
 * @param {number} size
 * @param {string} halign
 * @param {string} valign
 * @returns {KShape[]}
 */
export function makeTextWires(font, text, size, halign, valign) {
    const val5 = +size;
    let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3;
    try {
        ptr0 = passArray8ToWasm0(font, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passStringToWasm0(text, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passStringToWasm0(halign, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        len2 = WASM_VECTOR_LEN;
        ptr3 = passStringToWasm0(valign, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        len3 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr3) { wasm.__wbindgen_free(ptr3, len3 * 1, 1); }
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 1, 1); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.makeTextWires(ptr0, len0, ptr1, len1, val5, ptr2, len2, ptr3, len3);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v6 = getArrayJsValueFromWasm0(ret[0], ret[1]);
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v6;
}

/**
 * A torus about `center` square to `dir`.
 * @param {number} r1
 * @param {number} r2
 * @param {Float64Array | number[]} center
 * @param {Float64Array | number[]} dir
 * @returns {KShape}
 */
export function makeTorus(r1, r2, center, dir) {
    const val3 = +r1;
    const val4 = +r2;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(center, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(dir, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.makeTorus(val3, val4, ptr0, len0, ptr1, len1);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * A vertex.
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @returns {KShape}
 */
export function makeVertex(x, y, z) {
    const ret = wasm.makeVertex(x, y, z);
    return KShape.__wrap(ret);
}

/**
 * One wire of edges (and wires), put in an order that joins them.
 * @param {KShape[]} edges
 * @returns {KShape}
 */
export function makeWire(edges) {
    const ptr0 = passArrayJsValueToWasm0(edges, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.makeWire(ptr0, len0);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * Hidden-line removal of shapes seen along `dir` (2D x along `x_dir`).
 *
 * Returns the projected edges as numbers, one record after another:
 * `[visible (1|0), class (0 sharp, 1 smooth, 2 outline), contour (1|0), shape, kind (0 line,
 * 1 arc, 2 polyline), n, then n values]`: a line's `x0 y0 x1 y1`; an arc's
 * `cx cy r sx sy mx my ex ey full`; a polyline's `x y` pairs.
 *
 * `contour` marks the lines that bound the shape as seen: the outlines of curved faces, the
 * free edges of faces, and sharp edges between a face turned to the viewer and one turned
 * away (the outer edges of a box seen corner-on). `shape` is the index in `shapes` of the
 * shape the line came from, -1 if unknown.
 * @param {KShape[]} shapes
 * @param {Float64Array | number[]} dir
 * @param {Float64Array | number[]} x_dir
 * @param {boolean} hidden
 * @param {number} tol
 * @returns {Float64Array}
 */
export function project(shapes, dir, x_dir, hidden, tol) {
    const val4 = +hidden;
    const val5 = +tol;
    let ptr0, len0, ptr1, len1, ptr2, len2;
    try {
        ptr0 = passArrayJsValueToWasm0(shapes, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(dir, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
        ptr2 = passArrayF64ToWasm0(x_dir, wasm.__wbindgen_malloc);
        len2 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__externref_drop_slice(ptr0, len0); wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
        throw e;
    }
    const ret = wasm.project(ptr0, len0, ptr1, len1, ptr2, len2, val4, val5);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    var v6 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v6;
}

/**
 * Where the faces of `a` and `b` meet: a compound of edges (empty when they do not).
 * @param {KShape} a
 * @param {KShape} b
 * @returns {KShape}
 */
export function section(a, b) {
    _assertClass(a, KShape);
    _assertClass(b, KShape);
    const ret = wasm.section(a.__wbg_ptr, b.__wbg_ptr);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return KShape.__wrap(ret[0]);
}

/**
 * `a` cut in pieces by the tools (solids, faces or shells, or curves lying on its faces): a
 * compound of the pieces. A tool that misses a piece leaves it whole.
 * @param {KShape} a
 * @param {KShape[]} tools
 * @returns {KShape}
 */
export function split(a, tools) {
    _assertClass(a, KShape);
    const ptr0 = passArrayJsValueToWasm0(tools, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.split(a.__wbg_ptr, ptr0, len0);
    return KShape.__wrap(ret);
}

/**
 * Sets up the module: panics are reported to the console.
 */
export function start() {
    wasm.start();
}

/**
 * The session's tolerance: points nearer than this are one (mm).
 * @returns {number}
 */
export function tolerance() {
    const ret = wasm.tolerance();
    return ret;
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg_Error_208446807d0d1e30: function(arg0, arg1) {
            const ret = Error(getStringFromWasm0(arg0, arg1));
            return ret;
        },
        __wbg___wbindgen_is_undefined_be5b34249ff1fc15: function(arg0) {
            const ret = arg0 === undefined;
            return ret;
        },
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbg_error_757e9472f8410341: function(arg0, arg1) {
            let deferred0_0;
            let deferred0_1;
            try {
                deferred0_0 = arg0;
                deferred0_1 = arg1;
                console.error(getStringFromWasm0(arg0, arg1));
            } finally {
                wasm.__wbindgen_free(deferred0_0, deferred0_1, 1);
            }
        },
        __wbg_kshape_new: function(arg0) {
            const ret = KShape.__wrap(arg0);
            return ret;
        },
        __wbg_kshape_unwrap: function(arg0) {
            const ret = KShape.__unwrap(arg0);
            return ret;
        },
        __wbg_new_bb74001155cb8ca8: function() {
            const ret = new Error();
            return ret;
        },
        __wbg_now_463ac581d2fc7ea3: function() {
            const ret = Date.now();
            return ret;
        },
        __wbg_now_e7c6795a7f81e10f: function(arg0) {
            const ret = arg0.now();
            return ret;
        },
        __wbg_performance_7e4e4494fdc9d07a: function(arg0) {
            const ret = arg0.performance;
            return ret;
        },
        __wbg_stack_575c4e0918581b9c: function(arg0, arg1) {
            const ret = arg1.stack;
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32((arg0 >>> 0) + 4 * 1, len1, true);
            getDataViewMemory0().setInt32((arg0 >>> 0) + 4 * 0, ptr1, true);
        },
        __wbg_static_accessor_GLOBAL_THIS_003ee833af9699fc: function() {
            const ret = typeof globalThis === 'undefined' ? undefined : globalThis;
            return isLikeNone(ret) ? 0 : addToExternrefTable0(ret);
        },
        __wbg_static_accessor_GLOBAL_e4293fb22cbe77da: function() {
            const ret = typeof global === 'undefined' ? undefined : global;
            return isLikeNone(ret) ? 0 : addToExternrefTable0(ret);
        },
        __wbg_static_accessor_SELF_53bb20457401453d: function() {
            const ret = typeof self === 'undefined' ? undefined : self;
            return isLikeNone(ret) ? 0 : addToExternrefTable0(ret);
        },
        __wbg_static_accessor_WINDOW_b5e0810bfecb7feb: function() {
            const ret = typeof window === 'undefined' ? undefined : window;
            return isLikeNone(ret) ? 0 : addToExternrefTable0(ret);
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./cadrs_wasm_bg.js": import0,
    };
}

const KMeshFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_kmesh_free(ptr, 1));
const KShapeFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_kshape_free(ptr, 1));

function addToExternrefTable0(obj) {
    const idx = wasm.__externref_table_alloc();
    wasm.__wbindgen_externrefs.set(idx, obj);
    return idx;
}

function _assertClass(instance, klass) {
    if (!(instance instanceof klass)) {
        throw new Error(`expected instance of ${klass.name}`);
    }
}

function getArrayF32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayF64FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}

function getArrayJsValueFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    const mem = getDataViewMemory0();
    const result = [];
    for (let i = ptr; i < ptr + 4 * len; i += 4) {
        result.push(wasm.__wbindgen_externrefs.get(mem.getUint32(i, true)));
    }
    wasm.__externref_drop_slice(ptr, len);
    return result;
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function isLikeNone(x) {
    return x === undefined || x === null;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getFloat64ArrayMemory0().set(arg, ptr / 8);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayJsValueToWasm0(array, malloc) {
    const ptr = malloc(array.length * 4, 4) >>> 0;
    for (let i = 0; i < array.length; i++) {
        const add = addToExternrefTable0(array[i]);
        getDataViewMemory0().setUint32(ptr + 4 * i, add, true);
    }
    WASM_VECTOR_LEN = array.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedFloat32ArrayMemory0 = null;
    cachedFloat64ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    // PATCHED by build.sh: the wasm-pack default URL to a sibling .wasm is removed. ts/index.ts
    // always passes the module (the .wasm via its own URL, or the inlined base64), and a second
    // URL here would make bundlers emit, or fail to find, another copy.
    if (module_or_path === undefined) {
        throw new Error('cadrs-wasm: no module given. Use init() from @archiyou/cadrs-wasm instead of the raw glue.');
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
