declare module "occt-import-js" {
  interface OcctInitOptions {
    locateFile?: (name: string) => string;
  }
  interface OcctInstance {
    ReadStepFile: (
      buffer: Uint8Array,
      params?: {
        linearUnit?: "millimeter" | "meter";
        linearDeflectionType?: "bounding_box_ratio" | "absolute_value";
        linearDeflection?: number;
        angularDeflection?: number;
      },
    ) => {
      success: boolean;
      meshes: Array<{
        name?: string;
        color?: [number, number, number];
        attributes: {
          position: { array: ArrayLike<number> };
          normal?: { array: ArrayLike<number> };
        };
        index?: { array: ArrayLike<number> };
        brep_faces?: Array<{
          first: number;
          last: number;
          color?: [number, number, number] | null;
        }>;
      }>;
    };
  }
  export default function occtimportjs(opts?: OcctInitOptions): Promise<OcctInstance>;
}
