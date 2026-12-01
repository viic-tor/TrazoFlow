// Shared Trazo 0.2.0 schemas and minimal examples for Vercel Functions.
// Prefixed with "_" so Vercel does not expose this file as an HTTP endpoint.

export const VALID_TYPES = ["architecture", "workflow", "erd", "sequence", "chen", "state", "class"];
export const VALID_THEMES = ["light", "dark", "lagoon", "dusk"];

export const SCHEMAS = {
  architecture: `architecture: boxes (services, stores, queues, people) and arrows between them.
Top level: { type: "architecture", title, description?, theme?, direction?: "right"|"down", nodes: node[], groups?: group[], edges?: edge[] }
node: { id, label?, kind?: "client"|"user"|"gateway"|"service"|"function"|"database"|"cache"|"queue"|"storage"|"external", note?, source? }
group: { id, label?, children: id[] }
edge: "a -> b: label" (sync) | "a ~> b: label" (async) | { from, to, label?, style?: "sync"|"async"|"data" }
Rules: ids unique across nodes and groups; letters/digits/_ . - starting with letter or _; each node/group in at most 1 group; no containment cycles; no coordinates/sizes/colors; non-empty texts; <= 60 nodes.`,

  workflow: `workflow: steps joined by arrows, optionally in lanes.
Top level: { type: "workflow", title, description?, theme?, direction?: "down"|"right", steps: step[], lanes?: lane[], edges?: edge[] }
step: { id, label?, kind?: "task"|"start"|"end"|"decision"|"wait"|"subprocess", note?, detail?, source? }
lane: { id, label?, note?, steps: id[] }
edge: "a -> b: label" (sync) | "a ~> b: label" (async) | { from, to, label?, style?: "sync"|"async" }
Rules: start has no incoming edges; end has no outgoing edges; decision needs >= 2 labeled outgoing edges; with lanes, every step is in exactly 1 lane; <= 40 steps, <= 6 lanes.`,

  erd: `erd: tables with typed columns; each foreign key draws a relation.
Top level: { type: "erd", title, description?, theme?, tables: table[] }
table: { id, label?, note?, detail?, group?, source?, columns: column[] }
column: "name type [pk] [fk table.column] [unique] [null]" OR { name, type, pk?, unique?, nullable?, fk?: "table.column", note? }
Rules: unique column names per table; every table should have pk; fk targets ONE existing column with matching type (no composite keys); <= 40 tables, <= 30 columns per table.`,

  sequence: `sequence: participants and messages in chronological order.
Top level: { type: "sequence", title, description?, theme?, participants: participant[], messages: element[] }
participant: { id, label?, kind?: "actor"|"service"|"database"|"queue"|"external", note?, source? }
element: "a -> b: label" (sync) | "a ~> b: label" (async) | "a --> b: label" (reply) | { from, to, label?, style?: "sync"|"async"|"reply" } | { note, over: id|[id,id] } | { opt: { when, messages } } | { loop: { when, messages } } | { alt: [{ when, messages }, ...] }
Rules: reply to self (a --> a) is error; reply should follow an earlier request; alt needs >= 2 branches; max nesting depth 2; <= 8 participants, <= 60 messages.`,

  chen: `chen: Chen entity-relationship diagram (binary relationships).
Top level: { type: "chen", title, description?, theme?, entities: entity[], relationships?: relationship[] }
entity: { id, label?, weak?: boolean, note?, detail?, attributes: attribute[] }
attribute: "name" OR { name, kind?: "key"|"partial"|"multivalued"|"derived", children?: attribute[] }
relationship: { id, label?, identifying?: boolean, note?, attributes?: attribute[], participants: [{ entity, cardinality: "1"|"N"|"M", total?: boolean }, ...] }
Rules: exactly 2 participants per relationship (no ternary); weak entity needs an identifying relationship with total: true on its side; partial key only on weak entities, key never on weak; composite attributes max 2 levels.`,

  state: `state: UML state diagram (basic flat notation).
Top level: { type: "state", title, description?, theme?, states: state[], transitions?: transition[] }
state: { id, label?, kind?: "state"|"initial"|"final"|"exception", note?, detail?, source? }
transition: "from -> to: event" OR { from, to, label? }
Rules: exactly 1 initial state (1 outgoing, 0 incoming); final states have 0 outgoing; only arrow is ->; include event label on transitions; no composite states, history, choice or regions.`,

  class: `class: UML class diagram (basic notation).
Top level: { type: "class", title, description?, theme?, classes: cls[], relations?: string[] }
cls: { id, stereotype?: "abstract"|"interface"|"enum", attributes?: string[], methods?: string[], note?, detail?, source? }
member: "[+|-|#|~] name[: Type]" or "[+|-|#|~] name(params)[: Type]"; enums list constants in attributes and have NO methods.
relation: "A [m] op [m] B [: label]" where op is -- | --> | *-- | o-- | --|> | ..|> | ..> and m is 1|0..1|*|1..*|0..*|n..m (no multiplicity on --|>, ..|> or ..>).
Rules: realization (..|>) targets an interface; no generalization cycles; no packages, generics or nested classes.`
};

export const COMPACT_EXAMPLES = {
  architecture: {
    type: "architecture",
    title: "Web App",
    nodes: [
      { id: "web", label: "Web Client", kind: "client" },
      { id: "api", label: "API Service", kind: "service", note: "Handles HTTP requests." },
      { id: "db", label: "PostgreSQL", kind: "database" }
    ],
    edges: ["web -> api: HTTPS", "api -> db: SQL"]
  },
  workflow: {
    type: "workflow",
    title: "Approval Flow",
    steps: [
      { id: "start", kind: "start" },
      { id: "review", label: "Review request" },
      { id: "ok", label: "Approved?", kind: "decision" },
      { id: "ship", label: "Fulfill" },
      { id: "reject", label: "Reject" },
      { id: "end", kind: "end" }
    ],
    edges: ["start -> review", "review -> ok", "ok -> ship: yes", "ok -> reject: no", "ship -> end", "reject -> end"]
  },
  erd: {
    type: "erd",
    title: "Users and Orders",
    tables: [
      { id: "users", columns: ["id uuid pk", "email text unique"] },
      { id: "orders", columns: ["id uuid pk", "user_id uuid fk users.id", "total numeric(10, 2)"] }
    ]
  },
  sequence: {
    type: "sequence",
    title: "Login Flow",
    participants: [
      { id: "user", label: "User", kind: "actor" },
      { id: "api", label: "Auth API" },
      { id: "db", label: "Users DB", kind: "database" }
    ],
    messages: ["user -> api: POST /login", "api -> db: Find user", "db --> api: User record", "api --> user: 200 JWT"]
  },
  chen: {
    type: "chen",
    title: "Courses",
    entities: [
      { id: "student", label: "Student", attributes: [{ name: "id", kind: "key" }, "name"] },
      { id: "course", label: "Course", attributes: [{ name: "code", kind: "key" }, "title"] }
    ],
    relationships: [
      { id: "enrolls", label: "ENROLLS", participants: [{ entity: "student", cardinality: "N" }, { entity: "course", cardinality: "M" }] }
    ]
  },
  state: {
    type: "state",
    title: "Ticket Lifecycle",
    states: [
      { id: "s0", kind: "initial" },
      { id: "open", label: "Open" },
      { id: "closed", label: "Closed" },
      { id: "cancelled", label: "Cancelled", kind: "exception" },
      { id: "s1", kind: "final" }
    ],
    transitions: ["s0 -> open: create", "open -> closed: resolve", "open -> cancelled: cancel", "closed -> s1: archive", "cancelled -> s1: archive"]
  },
  class: {
    type: "class",
    title: "Orders Domain",
    classes: [
      { id: "Order", attributes: ["+ id: UUID"], methods: ["+ total(): Money"] },
      { id: "OrderLine", attributes: ["+ qty: int", "+ price: Money"] }
    ],
    relations: ["Order 1 *-- 1..* OrderLine : has"]
  }
};
