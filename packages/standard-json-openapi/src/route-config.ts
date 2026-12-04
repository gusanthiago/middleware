import type { H } from 'hono/types'
import type {
  HeadersObject,
  MediaTypeObject as OASMediaTypeObject,
  OperationObject,
  ReferenceObject,
  RequestBodyObject,
  ResponseObject,
  SchemaObject,
} from 'openapi3-ts/oas31'
import type { StandardOpenAPISchema } from './standard-schema.ts'

export type Method = 'delete' | 'get' | 'head' | 'options' | 'patch' | 'post' | 'put' | 'trace'

/** A Standard JSON Schema from any library, or a JSON Schema object passed through untouched. */
export type RouteSchema = ReferenceObject | SchemaObject | StandardOpenAPISchema

export type MediaTypeObject = { schema: RouteSchema } & Omit<OASMediaTypeObject, 'schema'>

export type ContentObject = Partial<Record<string, MediaTypeObject>>

export type RequestBody = { content: ContentObject } & Omit<RequestBodyObject, 'content'>

export type ResponseConfig = {
  content?: ContentObject
  /** An object schema, split into one header each, or a literal OpenAPI headers object. */
  headers?: HeadersObject | StandardOpenAPISchema
} & Omit<ResponseObject, 'content' | 'headers'>

export type RouteConfig = {
  hide?: boolean
  method: Method
  middleware?: H | H[]
  path: string
  request?: {
    body?: RequestBody
    cookies?: StandardOpenAPISchema
    /**
     * One object schema, or several. Each is documented and validated, but Hono keeps a single
     * `header` target, so `c.req.valid('header')` is typed only when one schema is given.
     */
    headers?: StandardOpenAPISchema | StandardOpenAPISchema[]
    params?: StandardOpenAPISchema
    query?: StandardOpenAPISchema
  }
  responses: {
    [statusCode: string]: ResponseConfig
  }
} & Omit<OperationObject, 'callbacks' | 'parameters' | 'requestBody' | 'responses'>
