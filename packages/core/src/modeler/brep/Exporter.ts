
// constants
import { MESHING_MAX_DEVIATION, MESHING_ANGULAR_DEFLECTION, MESHING_MINIMUM_POINTS, MESHING_TOLERANCE, MESHING_EDGE_MIN_LENGTH } from './constants';

import type { ArchiyouApp, AnyShapeOrCollection,
    ExportGLTFOptions, MeshingQualitySettings,
    toSVGOptions } from './types'

import { isBrowser } from './utils'

import { Shape } from './Shape'
import { ShapeCollection } from './ShapeCollection'
import { GLTFBuilder } from './GLTFBuilder'
import { RunnerOps } from '../../runner/RunnerOps'
import type { AnyShape } from './types'

//// TYPES ////

// avoid TS errors by extending global
declare global {

    interface Window {
        showOpenFilePicker:any,
        showSaveFilePicker:any,
    }

    interface globalThis
    {
        showOpenFilePicker:any,
        showSaveFilePicker:any,
    }

    interface Console {
        geom:any,
        user:any,
    }
}


import { getKernel } from './index' // OC global getter
import { scopedShapes, type ExportScopeOptions } from '../../exporters/exportScope'

export class Exporter
{
    //// SETTINGS ////
    DEFAULT_MESH_QUALITY = {
        linearDeflection: MESHING_MAX_DEVIATION,
        angularDeflection: MESHING_ANGULAR_DEFLECTION,
        tolerance: MESHING_TOLERANCE,
        edgeMinimalPoints: MESHING_MINIMUM_POINTS,
        edgeMinimalLength: MESHING_EDGE_MIN_LENGTH,
    }

    DEFAULT_GLTF_OPTIONS = {
        binary: true,
        archiyouFormat: true,
        archiyouOutput: { metrics: true, tables: true, docs: false, pipelines:true, formats: true, messages: true },
        includePointsAndLines: true,
        extraShapesAsPointLines: true,
        messages: [],
    } as ExportGLTFOptions

    //// END SETTINGS ////

    _ay:ArchiyouApp; // New method, see set Archiyou

    constructor(ay?:ArchiyouApp) 
    {
        this._ay = ay;
    }

    setArchiyou(ay:ArchiyouApp):this
    {
        this._ay = ay;
        return this;
    }

    /** Export given shapes or all shapes in Brep instance to STEP 
     *  Optionally supply a filename
    */
    exportToSTEP(shapes?:AnyShape|ShapeCollection, options:ExportScopeOptions = {}, filename?:string):string
    {
        const shapesToExport = new ShapeCollection(shapes as AnyShape);

        // Export given shape(s) or all in Brep instance
        const sceneShapes = (shapesToExport.length)
                                ? shapesToExport
                                : this._sceneShapes(options);
        const kShapes = new ShapeCollection(sceneShapes).toKShapes(); // filter might return only one Shape

        console.info(`Exporter::exportToSTEP: Output of ${kShapes.length} Shapes`);

        try
        {
            return new TextDecoder().decode(getKernel().exportStep(kShapes));
        }
        catch(e)
        {
            console.error(`Exporter::exportToSTEP: File Export to STEP failed: ${e?.message || e}`);
        }
    }

    /** Open a window to save the file in browser */
    async exportToSTEPWindow(content?:string)
    {
        const stepContent = content || this.exportToSTEP();
        await this._exportToFileWindow(stepContent, 'text/plain', 'step', 'STEP file');
    }

    /** Export given shapes or all shapes in Brep instance to STL
     *  Optionally supply a filename
    */
    exportToSTL(shapes?:AnyShape|ShapeCollection, options:ExportScopeOptions = {}, filename?:string):Uint8Array
    {
        const shapesToExport = new ShapeCollection(shapes);

        const sceneShapes = (shapesToExport.length)
                                    ? shapesToExport
                                    : this._sceneShapes(options);

        const kShapes = sceneShapes.toKShapes();

        console.info(`Exporter::exportToSTL: Output of ${kShapes.length} Shapes`);

        try
        {
            // binary STL
            return getKernel().exportStl(kShapes)?.buffer as any;
        }
        catch(e)
        {
            console.error(`Exporter::exportToSTL: Error exporting to STL (${e?.message || e}). Try again, or another format!`);
            return null;
        }
    }

    /** Open a window to save the STL file in browser */
    async exportToSTLWindow(content?:ArrayBuffer)
    {
        const stlContent = content || this.exportToSTL();
        await this._exportToFileWindow(stlContent, 'application/octet-stream', 'stl', 'STL file');
    }

    /**
     *  GLB export for brep geometry goes through the SHARED exporter. See Shape.toGLTF() /
     *  ShapeCollection.toGLTF(), which tessellate into meshup shapes (brep/toMeshup.ts) and
     *  write the file with the mesh kernel's GLTF builder, so brep and mesh runs emit the
     *  same extensions, extras and node names.
     */

    /** The Shapes in the host Modeler's scene that an export takes: the visible ones, unless the
     *  options ask for others (see exporters/exportScope.ts). An empty collection when this
     *  Exporter has no host (a standalone brep session). */
    _sceneShapes(options:ExportScopeOptions = {}):ShapeCollection
    {
        const scene = (this._ay as any)?.modeler?.scene?.();
        return new ShapeCollection(scene ? scopedShapes(scene, options) : []);
    }

    async exportToGLTF(shapes?:AnyShapeOrCollection, _options?:ExportGLTFOptions, _filename?:string):Promise<ArrayBuffer|null>
    {
        const target = shapes ?? null;
        if(!target)
        {
            console.error(`Exporter::exportToGLTF(): No shapes to export`);
            return null;
        }
        return await (target as any).toGLTF();
    }

    /** Export entire (visual) model by creating a isometric 2D view  
     * TODO: seperate these functions into export3DtoSVG and export2DtoSVG
    */
    exportToSVG(shapes?:ShapeCollection, options:toSVGOptions={}):string
    {
        const shapesToExport = ShapeCollection.isShapeCollection(shapes) 
                                    ? shapes // only selected shapes
                                    : this._sceneShapes(); // all visible ones in scene

        // if user forces only 2D export or shapes are all 2D anyway
        if(options?.only2D || shapesToExport.toArray().every(s => s.is2DXY()))
        {
            return this._export2DToSVG(shapesToExport, options);
        }
        else {
            return this._export3DToSVG(shapesToExport, options);
        }

    }

    /** Shortcut function to export 3D shapes to SVG 
        Make a isometry first
    */
    _export3DToSVG(shapes:ShapeCollection, options:toSVGOptions={})
    {
        if(!ShapeCollection.isShapeCollection(shapes) || shapes.length === 0)
        { 
            throw new Error(`Exporter::_export3DToSVG(): Please supply a ShapeCollection with at least one shape!`);
        }
        return shapes._isometry().toSVG(options);
    }

    /** Export 2D shapes to SVG */
    _export2DToSVG(shapes:ShapeCollection, options:toSVGOptions={})
    {
        if(!ShapeCollection.isShapeCollection(shapes) || shapes.length === 0)
        { 
            throw new Error(`Exporter::_export2DToSVG(): Please supply a ShapeCollection with at least one shape!`);
        }
        return shapes.toSVG(options);
    }

    /** Open browser file window to save svg */
    async exportToSVGWindow(content:string)
    {
       await this._exportToFileWindow(content, 'text/svg', 'svg', 'SVG file');
    }

    exportToDXF(shapes?:AnyShape|ShapeCollection, options:Record<string,any> = {}):string|null
    {
        const shapesToExport = new ShapeCollection(shapes);
        const exportShapes = (shapesToExport.length) 
                            ? shapesToExport 
                            : this._sceneShapes(options);

        if(exportShapes.length === 0)
        {
            console.warn(`Exporter::exportToDXF(): No visible shapes to export to DXF`);
            return null;
        }
        return exportShapes.toDXF();
    }


    /** Convenience method for exporting Shapes and save as file in browser and node
     *  @returns The file path or null if not successful
     *  IMPORTANT: save function in browser needs to be tied to user interaction
    */
    async save(filename:string, options:any={}, shapes?:ShapeCollection):Promise<string|undefined>
    {
        const EXTENTIONS_EXPORT_METHODS = {
            // extentions and mapping to exporter method
            'glb' : async (exp, shapes, filename, options) => await exp.exportToGLTF(shapes, options, filename),
            'svg': async (exp, shapes, filename, options) => exp.exportToSVG(shapes, options),
            'step': async (exp, shapes, filename, options) => exp.exportToSTEP(shapes, options, filename),
            'stl': async (exp, shapes, filename, options) => exp.exportToSTL(shapes, options, filename),
            'dxf' : async (exp, shapes, filename, options) => exp.exportToDXF(shapes, options, filename),
            // TODO: more
        }

        const ext = filename.split('.').pop();
        if(!Object.keys(EXTENTIONS_EXPORT_METHODS).includes(ext))
        {
            console.error(`Shape::save: Unsupported file extension to save file "${filename}".
                Please use any of these extensions: ${Object.keys(EXTENTIONS_EXPORT_METHODS).join(', ')}.
                Or as developer set mapping to export functions`);
            return;
        }
        const data = await EXTENTIONS_EXPORT_METHODS[ext](this, shapes, options, filename);        

        return await this._saveDataToFile(data, filename);
    }

    /** save raw data to file in browser of node
     *  returns the file path or undefined if not successful
    */
    async _saveDataToFile(data:any, filename:string):Promise<string|undefined>
    {
        if (isBrowser())
        {
            this.saveDataToFileWindow(data, filename);
            return filename; // no file path, only filename
        }
        else {
            // We are in backend Node
            const ops = new RunnerOps(); // some utils
            return await ops.saveBlobToFile(data, filename); // full path
        }
    }

    //// UTILS ////

    /** Simplified function to output data to a file window */
    async saveDataToFileWindow(data, filename:string)
    {
        const mime = this._mimeFromFileName(filename);
        const ext = filename.split('.').pop();
        await this._exportToFileWindow(data, mime, ext, `Save .${ext} File`);
    }

    /** Write data to local disk by opening a file picker in browser */
    async _exportToFileWindow(data:any, mime:string, ext:string, desc:string)
    {
        const fileHandle = await this.getNewFileHandle(desc, mime, ext);
        // Create a FileSystemWritableFileStream to write to
        const writable = await fileHandle.createWritable();
        // Write the contents of the file to the stream
        await writable.write(data);
        // Close the file and write the contents to disk.
        await writable.close();
        console.info(`Exporter::exportToWindow(): Saved file "${fileHandle.name}"`);
    }

    _getFileName():string
    {
        // Try to get script name from parent (Webworker (likely!), or Main))
        // TODO: Fix with new Runner structure
        return this._ay?.worker?.lastExecutionRequest?.script?.file_name || 'exportmodel';
    }

    _mimeFromFileName(fileName:string):string
    {
        const ext = fileName.split('.').pop();
        switch(ext)
        {
            case 'svg': return 'image/svg+xml';
            case 'dxf': return 'application/dxf';
            case 'stl': return 'application/sla';
            case 'step': return 'application/step';
            case 'glb': return 'model/gltf-binary';
            default: return 'application/octet-stream';
        }
    }

    // Taken from Cascade Studio
    async getNewFileHandle(desc, mime, ext, open = false)
    {
        const options = {
          types: [
            {
              description: desc,
              accept: {
                [mime]: ['.' + ext],
              },
            },
          ],
        };

        // open
        if (open) 
        {
            if (window.showOpenFilePicker) 
            {
                return await window.showOpenFilePicker(options);
            } 
            else {
                throw new Error("File Open Picker is not supported in this browser.");
            }
        } 
        // save
        else {
            // Chrome supports the file system API
            if (window.showSaveFilePicker)
            {
                return await window.showSaveFilePicker(options);
            } 
            else {
                // Fallback for unsupported browsers
                const exportFileName =  `${this._getFileName()}.${ext}`;
                return {
                    name:exportFileName,
                    async createWritable() 
                    {
                        const blobParts: Blob[] = [];
                        return {
                            async write(contents: Blob) 
                            {
                                blobParts.push(contents);
                            },
                            async close() {
                                const blob = new Blob(blobParts, { type: mime });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = exportFileName;
                                a.click();
                                URL.revokeObjectURL(url);
                            },
                        };
                    },
                };
            }
        }
    }



}