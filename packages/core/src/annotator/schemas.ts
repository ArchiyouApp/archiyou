import { Type } from 'typebox'
import { ModelUnitsSchema, PointLikeSchema } from '../modeler/schemas'

export const DimensionOptionsSchema = Type.Optional(
    Type.Object({
        /** The model unit the VALUE is in (mm, inch, …) — not whether to print it.
         *  Without the { default: 'mm' } of ModelUnitsSchema: TypeBox injected it whenever
         *  units was left out, so in a script built in inches every dimension that was not
         *  made from a Shape (autoDim, dimensionLine) read its inches as millimeters. Left
         *  out, a dimension measures in the model's unit (see DimensionLine.setOptions). */
        units:        Type.Optional(Type.Union([...ModelUnitsSchema.anyOf])),
        /** Print the unit after the value. Off by default: a metric drawing writes bare
         *  numbers and states the unit once in the title block. Imperial marks (6'-3") are
         *  notation rather than a unit suffix and are always kept. */
        showUnits:    Type.Optional(Type.Boolean()),
        offset:       Type.Optional(Type.Number()),
        offsetVec:    Type.Optional(PointLikeSchema),
        // Use inline literals (no `default`) to prevent TypeBox from injecting
        // 'x' via MainAxisSchema's { default: 'x' } when ortho is not supplied.
        ortho:        Type.Optional(Type.Union([
                          Type.Boolean(),
                          Type.Literal('x'),
                          Type.Literal('y'),
                          Type.Literal('z'),
                      ])),
        roundDecimals:Type.Optional(Type.Integer({ minimum: 0 })),
        /** Written before the value: 'Ø' for a diameter, '4x Ø' for four of them */
        prefix:       Type.Optional(Type.String()),
    })
)

export const LabelOptionsSchema = Type.Optional(
    Type.Object({
        class:      Type.Optional(Type.String()),  // extra CSS class for styling the HTML label
        shape:      Type.Optional(Type.Union([Type.Literal('circle'), Type.Literal('rect')])), // the box the text sits in (default 'circle')
        target:     Type.Optional(Type.Union([Type.Literal('circle'), Type.Literal('arrow'), Type.Literal('none')])), // marker at the anchor end (default 'circle')
        labelOnly:  Type.Optional(Type.Boolean()),  // just the label, no leader and no marker. The default on paper
        line:       Type.Optional(Type.Boolean()),  // draw a leader line from the anchor to the label
        length:     Type.Optional(Type.Number()),   // leader length — screen px in the viewer, page mm on paper
        offset:     Type.Optional(Type.Number()),   // DEPRECATED: `length`, viewer-side only
        angle:      Type.Optional(Type.Number()),   // leader angle in degrees, 0 = +x, 90 = up (default)
        turn:       Type.Optional(Type.Boolean()),  // with an angle: the way it prefers, but a drawing's layout may turn it clear of what is in the way
        circle:     Type.Optional(Type.Boolean()),  // DEPRECATED: `target: 'circle'` / `target: 'none'`
        arrow:      Type.Optional(Type.Boolean()),  // DEPRECATED: `target: 'arrow'`
        fill:       Type.Optional(Type.String()),   // fill of the label's box, on paper ('#1d1d1f': a filled badge)
        color:      Type.Optional(Type.String()),   // colour of the text, on paper (default black)
        stroke:     Type.Optional(Type.Boolean()),  // outline the box, on paper (default true)
    })
)

export const CalloutOptionsSchema = Type.Optional(
    Type.Object({
        at:         Type.Optional(PointLikeSchema),  // the point it points at, instead of one picked on the surface
        target:     Type.Optional(Type.Union([Type.Literal('auto'), Type.Literal('dot'), Type.Literal('arrow'), Type.Literal('none')])), // anchor end (default 'auto': a dot on a face, an arrow on an edge)
        side:       Type.Optional(Type.Union([Type.Literal('auto'), Type.Literal('left'), Type.Literal('right')])), // which side the text goes (default 'auto')
        maxWidth:   Type.Optional(Type.Integer({ minimum: 4 })), // characters per line before the text wraps
        class:      Type.Optional(Type.String()),    // extra CSS class for the viewer
    })
)
