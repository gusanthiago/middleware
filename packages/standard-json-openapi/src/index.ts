import { sValidator } from '@hono/standard-validator'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type {
  Context,
  Env,
  ErrorHandler,
  Handler,
  Input,
  MiddlewareHandler,
  NotFoundHandler,
  Schema,
  ToSchema,
  TypedResponse,
  ValidationTargets,
} from 'hono'
import { Hono } from 'hono'
import type { MergePath, MergeSchemaPath } from 'hono/types'
import type {
  ClientErrorStatusCode,
  InfoStatusCode,
  RedirectStatusCode,
  ServerErrorStatusCode,
  StatusCode,
  SuccessStatusCode,
} from 'hono/utils/http-status'
import type { JSONParsed, RemoveBlankRecord } from 'hono/utils/types'
import { mergePath } from 'hono/utils/url'
import type { OpenAPIObject } from 'openapi3-ts/oas30'
import type { OpenAPIObject as OpenAPIV31Object } from 'openapi3-ts/oas31'
import type { OpenAPIObjectConfig } from './generator.ts'
import { generateDocument, OpenAPIRegistry, TARGETS } from './generator.ts'
import type { ContentObject, MediaTypeObject, RequestBody, RouteConfig } from './route-config.ts'
import type { JSONSchemaTarget, StandardOpenAPISchema } from './standard-schema.ts'
import { isStandardJSONSchema } from './standard-schema.ts'
import type {
  AsArray,
  HasUndefined,
  MaybePromise,
  MiddlewareToHandlerType,
  OfHandlerType,
} from './utils.ts'
import { toArray } from './utils.ts'

/**
 * Every supported library — Zod 4 included — reports its two faces through `~standard.types`,
 * so nothing needs a library-specific escape hatch here.
 */
type InferInput<S> = S extends StandardSchemaV1 ? StandardSchemaV1.InferInput<S> : never
type InferOutput<S> = S extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<S> : never

type RequestTypes = NonNullable<RouteConfig['request']>

type IsJson<T> = T extends string
  ? T extends `application/${infer Start}json${infer _End}`
    ? Start extends '' | `${string}+` | `vnd.${string}+`
      ? 'json'
      : never
    : never
  : never

type IsForm<T> = T extends string
  ? T extends
      `application/x-www-form-urlencoded${infer _Rest}` | `multipart/form-data${infer _Rest}`
    ? 'form'
    : never
  : never

type ReturnJsonOrTextOrResponse<
  ContentType,
  Content,
  Status extends keyof StatusCodeRangeDefinitions | StatusCode,
> = ContentType extends string
  ? ContentType extends `application/${infer Start}json${infer _End}`
    ? Start extends '' | `${string}+` | `vnd.${string}+`
      ? TypedResponse<JSONParsed<Content>, ExtractStatusCode<Status>, 'json'>
      : never
    : ContentType extends `text/plain${infer _Rest}`
      ? TypedResponse<Content, ExtractStatusCode<Status>, 'text'>
      : Response
  : never

type EmptyObject = Record<never, never>

type RequestPart<R extends RouteConfig, Part extends string> = Part extends keyof R['request']
  ? R['request'][Part]
  : EmptyObject

type InputTypeBase<
  R extends RouteConfig,
  Part extends string,
  Type extends keyof ValidationTargets,
> = R['request'] extends RequestTypes
  ? RequestPart<R, Part> extends StandardOpenAPISchema
    ? {
        in: {
          [K in Type]: HasUndefined<ValidationTargets[K]> extends true
            ? {
                [K2 in keyof InferInput<RequestPart<R, Part>>]?: InferInput<
                  RequestPart<R, Part>
                >[K2]
              }
            : {
                [K2 in keyof InferInput<RequestPart<R, Part>>]: InferInput<RequestPart<R, Part>>[K2]
              }
        }
        out: { [K in Type]: InferOutput<RequestPart<R, Part>> }
      }
    : EmptyObject
  : EmptyObject

type InputTypeJson<R extends RouteConfig> = R['request'] extends RequestTypes
  ? R['request']['body'] extends RequestBody
    ? R['request']['body']['content'] extends ContentObject
      ? IsJson<keyof R['request']['body']['content']> extends never
        ? EmptyObject
        : R['request']['body']['content'][keyof R['request']['body']['content']] extends Record<
              'schema',
              StandardOpenAPISchema
            >
          ? {
              in: {
                json: InferInput<
                  R['request']['body']['content'][keyof R['request']['body']['content']]['schema']
                >
              }
              out: {
                json: InferOutput<
                  R['request']['body']['content'][keyof R['request']['body']['content']]['schema']
                >
              }
            }
          : EmptyObject
      : EmptyObject
    : EmptyObject
  : EmptyObject

type InputTypeForm<R extends RouteConfig> = R['request'] extends RequestTypes
  ? R['request']['body'] extends RequestBody
    ? R['request']['body']['content'] extends ContentObject
      ? IsForm<keyof R['request']['body']['content']> extends never
        ? EmptyObject
        : R['request']['body']['content'][keyof R['request']['body']['content']] extends Record<
              'schema',
              StandardOpenAPISchema
            >
          ? {
              in: {
                form: InferInput<
                  R['request']['body']['content'][keyof R['request']['body']['content']]['schema']
                >
              }
              out: {
                form: InferOutput<
                  R['request']['body']['content'][keyof R['request']['body']['content']]['schema']
                >
              }
            }
          : EmptyObject
      : EmptyObject
    : EmptyObject
  : EmptyObject

type InputTypeParam<R extends RouteConfig> = InputTypeBase<R, 'params', 'param'>
type InputTypeQuery<R extends RouteConfig> = InputTypeBase<R, 'query', 'query'>
type InputTypeHeader<R extends RouteConfig> = InputTypeBase<R, 'headers', 'header'>
type InputTypeCookie<R extends RouteConfig> = InputTypeBase<R, 'cookies', 'cookie'>

type ExtractContent<T> = T extends {
  [K in keyof T]: infer A
}
  ? A extends Record<'schema', StandardOpenAPISchema>
    ? InferOutput<A['schema']>
    : never
  : never

interface StatusCodeRangeDefinitions {
  '1XX': InfoStatusCode
  '2XX': SuccessStatusCode
  '3XX': RedirectStatusCode
  '4XX': ClientErrorStatusCode
  '5XX': ServerErrorStatusCode
}
type RouteConfigStatusCode = keyof StatusCodeRangeDefinitions | StatusCode
type ExtractStatusCode<T extends RouteConfigStatusCode> = T extends keyof StatusCodeRangeDefinitions
  ? StatusCodeRangeDefinitions[T]
  : T
type DefinedStatusCodes<R extends RouteConfig> = keyof R['responses'] & RouteConfigStatusCode
export type RouteConfigToTypedResponse<R extends RouteConfig> =
  | ('default' extends keyof R['responses']
      ? R['responses']['default'] extends { content: infer Content }
        ? undefined extends Content
          ? never
          : ReturnJsonOrTextOrResponse<
              keyof Content,
              ExtractContent<Content>,
              Exclude<StatusCode, ExtractStatusCode<DefinedStatusCodes<R>>>
            >
        : TypedResponse<
            EmptyObject,
            Exclude<StatusCode, ExtractStatusCode<DefinedStatusCodes<R>>>,
            string
          >
      : never)
  | {
      [Status in DefinedStatusCodes<R>]: R['responses'][Status] extends { content: infer Content }
        ? undefined extends Content
          ? never
          : ReturnJsonOrTextOrResponse<
              keyof R['responses'][Status]['content'],
              ExtractContent<R['responses'][Status]['content']>,
              Status
            >
        : TypedResponse<EmptyObject, ExtractStatusCode<Status>, string>
    }[DefinedStatusCodes<R>]

export type Hook<T, E extends Env, P extends string, R> = (
  result: (
    | {
        data: T
        // Whatever library the schema came from, failures arrive as Standard Schema issues.
        error: readonly StandardSchemaV1.Issue[]
        success: false
      }
    | {
        data: T
        success: true
      }
  ) & { target: keyof ValidationTargets },
  c: Context<E, P>
) => R

type ConvertPathType<T extends string> = T extends `${infer Start}{${infer Param}}${infer Rest}`
  ? `${Start}:${Param}${ConvertPathType<Rest>}`
  : T

export interface OpenAPIHonoOptions<E extends Env> {
  defaultHook?: Hook<any, E, any, any>
  /**
   * JSON Schema dialects to try when asking a schema library to describe itself. Defaults try
   * OpenAPI-native targets first, then draft fallbacks. Override when a library only supports
   * specific dialects — e.g. ArkType with OpenAPI 3.0: `{ '3.0': ['draft-07'] }`.
   */
  jsonSchemaTargets?: {
    '3.0'?: JSONSchemaTarget[]
    '3.1'?: JSONSchemaTarget[]
  }
}
type HonoInit<E extends Env> = ConstructorParameters<typeof Hono>[0] & OpenAPIHonoOptions<E>

type RouteMiddlewareParams<R extends RouteConfig> = OfHandlerType<
  MiddlewareToHandlerType<AsArray<R['middleware']>>
>

export type RouteConfigToEnv<R extends RouteConfig> =
  RouteMiddlewareParams<R> extends never ? Env : RouteMiddlewareParams<R>['env']

export type RouteHandler<
  R extends RouteConfig,
  E extends Env = RouteConfigToEnv<R>,
  I extends Input = ComputeInput<R>,
  P extends string = ConvertPathType<R['path']>,
> = Handler<E, P, I, HandlerReturn<R>>

export type RouteHook<
  R extends RouteConfig,
  E extends Env = RouteConfigToEnv<R>,
  I extends Input = ComputeInput<R>,
  P extends string = ConvertPathType<R['path']>,
> = Hook<I, E, P, Promise<Response> | Response | RouteConfigToTypedResponse<R> | undefined>

export type OpenAPIObjectConfigure<E extends Env, P extends string> =
  ((context: Context<E, P>) => OpenAPIObjectConfig) | OpenAPIObjectConfig

/** Per-call options for document generation. */
export interface OpenAPIDocumentOptions {
  /**
   * JSON Schema dialects to try for this document. Overrides the app's `jsonSchemaTargets` for
   * the matching OpenAPI version.
   */
  jsonSchemaTargets?: JSONSchemaTarget[]
}

// All request input types (param, query, header, cookie, form, json) merged for a route.
type ComputeInput<R extends RouteConfig> = InputTypeCookie<R> &
  InputTypeForm<R> &
  InputTypeHeader<R> &
  InputTypeJson<R> &
  InputTypeParam<R> &
  InputTypeQuery<R>

// When the route pins response content types, only a `TypedResponse` may be returned.
type PinsResponseContent<R extends RouteConfig> = R extends {
  responses: { [statusCode: number]: { content: { [mediaType: string]: MediaTypeObject } } }
}
  ? true
  : false

// The value a route handler may return.
type HandlerReturn<R extends RouteConfig> =
  PinsResponseContent<R> extends true
    ? MaybePromise<RouteConfigToTypedResponse<R>>
    : MaybePromise<Response> | MaybePromise<RouteConfigToTypedResponse<R>>

// Like `HandlerReturn`, but for hooks, which may also return `undefined`.
type HookReturn<R extends RouteConfig> =
  PinsResponseContent<R> extends true
    ? MaybePromise<RouteConfigToTypedResponse<R>> | undefined
    : MaybePromise<Response> | MaybePromise<RouteConfigToTypedResponse<R>> | undefined

interface BodyValidatorEntry {
  matches: (contentType: string) => boolean
  target: 'form' | 'json'
  validator: MiddlewareHandler
}

/** The request-body targets Hono validates, each with the Content-Types it covers. */
const BODY_TARGETS = [
    ['json', isJSONContentType],
    ['form', isFormContentType],
  ] as const satisfies readonly (readonly ['form' | 'json', (contentType: string) => boolean])[],
  /**
   * When the body is optional, only run validation if the request's Content-Type matches;
   * otherwise treat the body as empty so handlers still get `c.req.valid(...)`.
   */
  optionalBodyValidator = (
    target: 'form' | 'json',
    validator: MiddlewareHandler,
    matches: (contentType: string) => boolean
  ): MiddlewareHandler => {
    return async (c, next) => {
      const contentType = c.req.header('content-type')
      if (contentType != null && contentType.length > 0 && matches(contentType)) {
        return validator(c, next)
      }
      c.req.addValidatedData(target, {})
      await next()
    }
  }

export class OpenAPIHono<
  E extends Env = Env,
  S extends Schema = EmptyObject,
  BasePath extends string = '/',
> extends Hono<E, S, BasePath> {
  defaultHook?: OpenAPIHonoOptions<E>['defaultHook']
  declare notFound: (handler: NotFoundHandler<E>) => OpenAPIHono<E, S, BasePath>
  // Type overrides to return OpenAPIHono instead of Hono
  declare onError: (handler: ErrorHandler<E>) => OpenAPIHono<E, S, BasePath>
  openAPIRegistry: OpenAPIRegistry

  #jsonSchemaTargets: NonNullable<OpenAPIHonoOptions<E>['jsonSchemaTargets']>

  #parentApp?: OpenAPIHono<any, any, any>

  constructor(init?: HonoInit<E>) {
    super(init)
    this.openAPIRegistry = new OpenAPIRegistry()
    this.defaultHook = init?.defaultHook
    this.#jsonSchemaTargets = init?.jsonSchemaTargets ?? {}
  }

  override basePath<SubPath extends string>(
    path: SubPath
  ): OpenAPIHono<E, S, MergePath<BasePath, SubPath>> {
    const cloned = super.basePath(path),
      newApp = new OpenAPIHono<E, S, MergePath<BasePath, SubPath>>({
        ...(this.defaultHook ? { defaultHook: this.defaultHook } : {}),
        jsonSchemaTargets: this.#jsonSchemaTargets,
      })
    newApp.router = cloned.router
    newApp.routes = cloned.routes
    newApp.openAPIRegistry = this.openAPIRegistry
    newApp.#parentApp = this.#parentApp ?? this
    const { getPath } = cloned,
      clonedInternal = cloned as unknown as { _basePath: string; errorHandler: ErrorHandler<E> }
    Object.assign(newApp, {
      _basePath: clonedInternal._basePath,
      errorHandler: clonedInternal.errorHandler,
      getPath,
    })
    return newApp
  }

  doc = <P extends string>(
    path: P,
    configureObject: OpenAPIObjectConfigure<E, P>,
    documentOptions?: OpenAPIDocumentOptions
  ): OpenAPIHono<
    E,
    S & ToSchema<'get', MergePath<BasePath, P>, EmptyObject, EmptyObject>,
    BasePath
  > => {
    this.get(path, (c) => {
      const objectConfig =
        typeof configureObject === 'function' ? configureObject(c) : configureObject
      return c.json(this.getOpenAPIDocument(objectConfig, documentOptions))
    })
    return this
  }

  doc31 = <P extends string>(
    path: P,
    configureObject: OpenAPIObjectConfigure<E, P>,
    documentOptions?: OpenAPIDocumentOptions
  ): OpenAPIHono<
    E,
    S & ToSchema<'get', MergePath<BasePath, P>, EmptyObject, EmptyObject>,
    BasePath
  > => {
    this.get(path, (c) => {
      const objectConfig =
        typeof configureObject === 'function' ? configureObject(c) : configureObject
      return c.json(this.getOpenAPI31Document(objectConfig, documentOptions))
    })
    return this
  }

  getOpenAPI31Document = (
    objectConfig: OpenAPIObjectConfig,
    documentOptions?: OpenAPIDocumentOptions
  ): OpenAPIV31Object => this.#generate('3.1', objectConfig, documentOptions)

  getOpenAPIDocument = (
    objectConfig: OpenAPIObjectConfig,
    documentOptions?: OpenAPIDocumentOptions
  ): OpenAPIObject => this.#generate('3.0', objectConfig, documentOptions) as OpenAPIObject

  /**
   *
   * @param {RouteConfig} route - The route definition which you create with `createRoute()`.
   * @param {Handler} handler - The handler. If you want to return a JSON object, you should specify the status code with `c.json()`.
   * @param {Hook} hook - Optional. The hook method defines what it should do after validation.
   * @example
   * app.openapi(
   *   route,
   *   (c) => {
   *     // ...
   *     return c.json(
   *       {
   *         age: 20,
   *         name: 'Young man',
   *       },
   *       200 // You should specify the status code even if it's 200.
   *     )
   *   },
   *  (result, c) => {
   *    if (!result.success) {
   *      return c.json(
   *        {
   *          code: 400,
   *          message: 'Custom Message',
   *        },
   *        400
   *      )
   *    }
   *  }
   *)
   */
  openapi = <
    R extends RouteConfig,
    I extends Input = ComputeInput<R>,
    P extends string = ConvertPathType<R['path']>,
  >(
    { hide, middleware: routeMiddleware, ...route }: R,
    handler: Handler<
      // use the env from the middleware if it's defined
      R['middleware'] extends MiddlewareHandler | MiddlewareHandler[]
        ? E & RouteMiddlewareParams<R>['env']
        : E,
      P,
      I,
      HandlerReturn<R>
    >,
    hook?: Hook<I, E, P, HookReturn<R>> | undefined
  ): OpenAPIHono<
    E,
    S & ToSchema<R['method'], MergePath<BasePath, P>, I, RouteConfigToTypedResponse<R>>,
    BasePath
  > => {
    if (!hide) {
      this.openAPIRegistry.registerPath(route)
    }

    const effectiveHook: Hook<I, E, P, HookReturn<R>> = hook ??
      ((result, c) => {
        const resolved = this.#resolveDefaultHook()
        return resolved?.(result, c) as HookReturn<R> | undefined
      }),
      validate = (target: keyof ValidationTargets, schema: unknown) => {
        // A hand-written JSON Schema describes the document but cannot validate anything.
        if (!isStandardJSONSchema(schema)) {
          return undefined
        }
        return sValidator(target, schema, effectiveHook as never) as MiddlewareHandler
      },
      validators: MiddlewareHandler[] = [],
      push = (validator: MiddlewareHandler | undefined) => {
        if (validator) {
          validators.push(validator)
        }
      }

    push(validate('query', route.request?.query))
    push(validate('param', route.request?.params))
    // `headers` may be several schemas. Each one validates; Hono keeps one `header` target,
    // so `c.req.valid('header')` holds the last schema's output.
    for (const headers of toArray(route.request?.headers)) {
      push(validate('header', headers))
    }
    push(validate('cookie', route.request?.cookies))

    const bodyContent = route.request?.body?.content,
      bodyEntries: BodyValidatorEntry[] = [],
      bodyRequired = route.request?.body?.required

    for (const [mediaType, media] of Object.entries(bodyContent ?? {})) {
      if (!media) {
        continue
      }
      for (const [target, matches] of BODY_TARGETS) {
        if (!matches(mediaType)) {
          continue
        }
        const validator = validate(target, media.schema)
        if (validator) {
          bodyEntries.push({ matches, target, validator })
        }
      }
    }

    if (bodyEntries.length === 1 && bodyEntries[0] != null) {
      const { matches, target, validator } = bodyEntries[0]
      push(bodyRequired ? validator : optionalBodyValidator(target, validator, matches))
    } else if (bodyEntries.length > 1) {
      if (bodyRequired) {
        push(async (c, next) => {
          const contentType = c.req.header('content-type') ?? '',
            matched = bodyEntries.find((entry) => entry.matches(contentType)) ?? bodyEntries[0]
          return matched.validator(c, next)
        })
      } else {
        for (const { matches, target, validator } of bodyEntries) {
          push(optionalBodyValidator(target, validator, matches))
        }
      }
    }

    const middleware = toArray(routeMiddleware)

    this.on(
      [route.method],
      [route.path.replaceAll(/\{([^}]+)\}/g, ':$1')],
      ...middleware,
      ...validators,
      handler
    )
    return this
  }

  override route<
    SubPath extends string,
    SubEnv extends Env,
    SubSchema extends Schema,
    SubBasePath extends string,
  >(
    path: SubPath,
    app: Hono<SubEnv, SubSchema, SubBasePath>
  ): OpenAPIHono<E, MergeSchemaPath<SubSchema, MergePath<BasePath, SubPath>> & S, BasePath>
  override route(path: string): Hono<E, RemoveBlankRecord<S>, BasePath>
  override route<
    SubPath extends string,
    SubEnv extends Env,
    SubSchema extends Schema,
    SubBasePath extends string,
  >(
    path: SubPath,
    app?: Hono<SubEnv, SubSchema, SubBasePath>
  ): OpenAPIHono<E, MergeSchemaPath<SubSchema, MergePath<BasePath, SubPath>> & S, BasePath> {
    const pathForOpenAPI = path.replaceAll(/:([^/]+)/g, '{$1}')
    super.route(path, app as Hono<SubEnv, SubSchema, SubBasePath>)

    if (!(app instanceof OpenAPIHono)) {
      return this
    }

    app.#parentApp ??= this

    const subBasePath = (app as unknown as { _basePath: string })._basePath.replaceAll(
        /:([^/]+)/g,
        '{$1}'
      ),
      prefix = (routePath: string) => mergePath(pathForOpenAPI, subBasePath, routePath)

    app.openAPIRegistry.definitions.forEach((def) => {
      switch (def.type) {
        case 'component':
          this.openAPIRegistry.registerComponent(def.componentType, def.name, def.component)
          return

        case 'schema':
          this.openAPIRegistry.register(def.name, def.schema)
          return

        case 'route':
          this.openAPIRegistry.registerPath({
            ...def.route,
            path: prefix(def.route.path),
          })
          return

        case 'webhook':
          this.openAPIRegistry.registerWebhook({
            ...def.webhook,
            path: prefix(def.webhook.path),
          })
          return

        default: {
          const exhaustive: never = def
          throw new Error(`Unknown registry type: ${JSON.stringify(exhaustive)}`)
        }
      }
    })

    return this
  }

  #generate(
    version: '3.0' | '3.1',
    objectConfig: OpenAPIObjectConfig,
    documentOptions?: OpenAPIDocumentOptions
  ): OpenAPIV31Object {
    const document = generateDocument(
        this.openAPIRegistry.definitions,
        objectConfig,
        version,
        documentOptions?.jsonSchemaTargets ?? this.#jsonSchemaTargets[version]
      ),
      basePath = (this as unknown as { _basePath?: string })._basePath
    return basePath != null && basePath.length > 0
      ? addBasePathToDocument(document, basePath)
      : document
  }

  #resolveDefaultHook(): OpenAPIHonoOptions<any>['defaultHook'] {
    if (this.defaultHook) {
      return this.defaultHook
    }
    const seen = new Set<OpenAPIHono<any, any, any>>([this])
    let parent = this.#parentApp
    while (parent && !seen.has(parent)) {
      if (parent.defaultHook) {
        return parent.defaultHook
      }
      seen.add(parent)
      parent = parent.#parentApp
    }
    return undefined
  }
}

type RoutingPath<P extends string> = P extends `${infer Head}{${infer Param}}${infer Tail}`
  ? `${Head}:${Param}${RoutingPath<Tail>}`
  : P

export function createRoute<R extends RouteConfig>(
  routeConfig: R
): R & {
  getRoutingPath: () => RoutingPath<R['path']>
} {
  const route = {
    ...routeConfig,
    getRoutingPath(): RoutingPath<R['path']> {
      return routeConfig.path.replaceAll(/\{([^}]+)\}/g, ':$1') as RoutingPath<R['path']>
    },
  }
  return Object.defineProperty(route, 'getRoutingPath', { enumerable: false })
}

export { isStandardJSONSchema, OpenAPIRegistry, TARGETS }
export type { ComponentType, Definition, OpenAPIObjectConfig } from './generator.ts'
export type {
  ContentObject,
  MediaTypeObject,
  Method,
  RequestBody,
  ResponseConfig,
  RouteConfig,
  RouteSchema,
} from './route-config.ts'
export type { JSONSchema, JSONSchemaTarget, StandardOpenAPISchema } from './standard-schema.ts'

function addBasePathToDocument<T extends { paths?: Record<string, unknown> }>(
  document: T,
  basePath: string
): T {
  const normalizedBasePath = basePath.replaceAll(/:([^/]+)/g, '{$1}'),
    updatedPaths: Record<string, unknown> = {}

  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    updatedPaths[mergePath(normalizedBasePath, path)] = pathItem
  }

  return { ...document, paths: updatedPaths }
}

function isJSONContentType(contentType: string) {
  return /^application\/(?:[a-z-.]+\+)?json/.test(contentType)
}

function isFormContentType(contentType: string) {
  return (
    contentType.startsWith('multipart/form-data') ||
    contentType.startsWith('application/x-www-form-urlencoded')
  )
}
