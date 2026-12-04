<!-- Copyright (c) 2026 Erick Bourgeois, Recess -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# 01: A generic stage for demos and live views

> **Goal.** Turn the 3D code under `assets/` into a framework any Recess
> project (mediatore, banlieue, notaio, theatre) can use for two things:
>
> 1. **Scripted demos**: "acts and scenes" written as data, played in a
>    browser with no server, for example how OpenBao creates the CA PKI in
>    banlieue's x509pop install.
> 2. **Live relational views**: a picture of any set of objects and the
>    relations between them (Kubernetes itself, a controller's resources and
>    what owns what, a network's nodes and links), fed by a stream of
>    changes.
>
> The framework is **theatre.js**, and it is for other people too: someone
> who has never seen Recess can build a demo of their own system, act by
> act and scene by scene. **Recess is its worked example and its real-world
> use**: the same library that plays a stranger's demo runs theatre's live
> views of mediatore and banlieue.
>
> **Stop condition.** theatre's three 3D views run on the framework with no
> change a reader can see. A person outside Recess can follow the guide and
> have their own first scene playing in minutes, then add scenes and acts
> one at a time, seeing each as they write it. One demo that is not about mediatore (the
> OpenBao PKI one) plays from a data file in a static page. One live view
> of a controller theatre knows nothing about is made from a description of
> its kinds and relations, with no new drawing code. The framework is one
> vendored file with no dependency and no build step.
>
> **Status (2026-12-03): not started.** Written from a reading of the tree;
> the pieces exist, three times over, inside the views.

Baseline when written: `909884a` (2026-12-03), with a rename from recess to
theatre in flight in the working tree. This roadmap reserves **ADR-0003**
(the framework's shape and where it lives), **ADR-0004** (the demo file
format) and **ADR-0005** (how a demo is authored).

**The name needs a decision before anything is published.** "Theatre.js"
is already an animation library for the web (theatrejs.com, `@theatre/core`
on npm), with a timeline editor of its own. Shipping another library under
the same name would be confused with it in search, on npm and in
conversation. ADR-0003 either picks a distinct published name (the repo
and the binary can stay `theatre`) or records why the clash is acceptable.
It should also say in one paragraph why this is not a job for that
library: it animates properties of an existing scene on a timeline, while
this one draws a system (actors, relations, things travelling between
them) from a description and from a live stream.

## What exists today (reading, 2026-12-03)

No build step, no `package.json`, no dependency: classic scripts compiled
into the binary by `include_str!` in `src/web.rs`. Each 3D page loads
`cli.js`, then `theatre.js`, then its own view, and the view reads what
`theatre.js` declared at the top level.

| File | Lines | What it holds |
| --- | --- | --- |
| `assets/theatre.js` | 634 | The renderer (math, camera, projection, near-plane clipping, fog, glow, lines, on-demand frames), the shapes, picking and drag-to-move with a saved layout. **And** mediatore's set: the issuer, broker, API, SPIRE and OpenBao stations, the authorization checks, the "by design" facts |
| `assets/agentsandbox.js` | 2644 | One run as a journey: a **director** that derives the act from the run's state, camera poses per act, envelopes travelling along arcs, the inspector |
| `assets/admin.js` | 1878 | Every live agent: a store fed by `snapshot`/`put`/`del`/`note`, nodes, packets, labels, details |
| `assets/kubernetes.js` | 2115 | The cluster: the same store, nodes that persist and ease to a layout, owner references drawn as links, admission policies, details |
| `src/demo.rs` | 452 | The demo's script, in Rust: it feeds the live event stream with placeholder values |

Three things follow from that:

- **The framework is already written, three times.** `admin.js` and
  `kubernetes.js` have the same eight sections in the same order (the data,
  the scene's nodes, labels, the frame, the bar and captions, the details,
  selection and input), each with its own copy of the store, the node map
  and the label code.
- **There is a director, but no script.** `agentsandbox.js` works out which
  act a run has reached (`targetAct`) from live state and moves the camera
  to that act's pose. Nothing can be told "play act 3": a demo today needs
  the Rust server to emit events.
- **Relations are hand-drawn per kind.** `kubernetes.js` resolves
  `metadata.ownerReferences` by uid and draws the links, but which kinds
  exist and how they relate is code, not a description.

## The shape

Four layers, each usable without the ones above it. The names are
proposals for ADR-0003 to settle.

| Layer | What it is | Comes from |
| --- | --- | --- |
| **stage** | Canvas, camera, projection, fog, glow, lines, shapes, frames on demand, picking, drag, labels pinned to points | the generic half of `theatre.js`, plus the label code the views repeat |
| **graph** | A store of objects by kind and key, fed by `snapshot`/`put`/`del`/`note`; nodes that persist, ease to their place and fade when gone; relations between them; a layout (rooms, rings, tiers) | `admin.js` and `kubernetes.js` "the data" and "the scene's nodes" |
| **director** | A timeline of acts, scenes and cues; play, pause, step, scrub; a camera pose per scene; captions | `agentsandbox.js` "the director" and "camera direction", with the script made data |
| **set** | A project's own actors and what they look like: mediatore's stations, banlieue's hosts and guests, a controller's kinds | the mediatore half of `theatre.js` becomes the first one |

### Scripted demos: acts, scenes, cues

A demo is one data file: a set (which actors, where they stand), then acts,
each with scenes, each with cues. No code in it. A sketch, for ADR-0004 to
make exact:

```js
{
  title: "x509pop: where the attestation CA comes from",
  set: {
    actors: {
      bao:   { shape: "vault", at: [-6, 0, 0], label: "OpenBao" },
      host:  { shape: "rack",  at: [0, 0, 0],  label: "host-01" },
      guest: { shape: "box",   at: [6, 0, 0],  label: "guest" },
    },
  },
  acts: [
    { title: "OpenBao mints the CA",
      scenes: [
        { caption: "A PKI mount, and a root that never leaves it",
          camera: { look: "bao", from: [-3, 3, 9] },
          cues: [
            { light: "bao" },
            { spawn: "ca", shape: "seal", at: "bao", label: "attestation CA" },
          ] },
        { caption: "The host asks for an intermediate",
          cues: [
            { send: "csr", from: "host", to: "bao", label: "CSR" },
            { send: "cert", from: "bao", to: "host", label: "intermediate", after: "csr" },
          ] },
      ] },
  ],
}
```

The cue vocabulary stays small: `light` and `dim` an actor, `spawn` and
`remove` one, `send` something along an arc, `link` two actors, `say` a
caption, `camera`, `wait`. The same cues are what a live view fires when a
change arrives, so a demo and a live view draw with the same code.

### Building a demo, act by act and scene by scene

The file is the format, but nobody should have to write the whole file
before seeing anything. Authoring is three steps up the same ladder, and
each one is usable without the next:

1. **Write and watch.** A player page that takes a demo file, reloads when
   the file changes, and stays on the scene being edited. Add a scene, save,
   see it. Step keys move by cue, scene and act; the address bar holds the
   place (`#act=2&scene=1`), so a link opens a demo at a given scene.
2. **A builder for people who prefer code.** The same demo, written as
   calls that read like a script and produce the same data:

   ```js
   const d = demo("x509pop: where the attestation CA comes from");
   const bao = d.actor("bao", "vault", [-6, 0, 0], "OpenBao");
   const host = d.actor("host", "rack", [0, 0, 0], "host-01");

   d.act("OpenBao mints the CA")
     .scene("A PKI mount, and a root that never leaves it")
       .camera({ look: bao, from: [-3, 3, 9] })
       .light(bao)
       .spawn("ca", "seal", { at: bao, label: "attestation CA" })
     .scene("The host asks for an intermediate")
       .send("CSR", host, bao)
       .send("intermediate", bao, host);
   ```

3. **Directing on the stage.** In the player's edit mode, the things that
   are tedious to type are done by hand and written back to the file: drag
   an actor to place it (the views already do this and save the layout),
   fly the camera and press a key to keep the pose for this scene, add a
   scene after the current one, reorder scenes. Cues and captions are still
   typed. This is not a general visual editor, and it stops there.

Mistakes are caught where they are made: a cue that names an actor the set
does not have, or a `send` between two actors with no positions, is an
error on the player's page with the act, the scene and the cue in it, not a
blank canvas.

### Recess as the worked example

Every Recess project gets a demo and, where it has a controller, a live
view, and those are the framework's examples and its tests:

| Example | Kind | Shows |
| --- | --- | --- |
| theatre's AgentSandbox, Admin and Kubernetes views | live | the framework under real load, with sign-in and per-person RBAC around it |
| How OpenBao creates the CA PKI in banlieue's x509pop install | demo | a story told from a data file, no server |
| banlieue's Providers, VirtualMachines and pools | live | a controller drawn from a kinds-and-relations description |
| A claim through mediatore, mint to exit | demo | the journey `--demo` tells today, as a file anyone can read and change |

The guide teaches from these: its first page is a ten-line demo, and each
later page opens one of the examples above and changes it.

### Live relational views: kinds and relations

A live view is a description, plus a stream. The description says which
kinds exist, what each looks like, and how they relate; the stream is the
`snapshot`/`put`/`del`/`note` messages theatre's server already sends.

```js
{
  kinds: {
    Provider:       { shape: "rack", tier: 0 },
    VirtualMachine: { shape: "box",  tier: 1, state: "status.phase" },
    Pod:            { shape: "prism", tier: 2 },
  },
  relations: [
    { name: "owns",    from: "*", to: "*", by: "metadata.ownerReferences[].uid" },
    { name: "runs on", from: "VirtualMachine", to: "Provider", by: "spec.providerRef.name" },
    { name: "reaches", from: "Pod", to: "Service", by: "selector" },
  ],
  layout: "rooms-by-namespace",
}
```

Three relations cover most of Kubernetes and most controllers: an owner
reference, a named reference in a field, and a label selector. A network
view is the same thing with nodes and links in place of objects and owners,
and a packet along a link is a `send` cue.

What stays in theatre and out of the framework: the Rust side that reads the
cluster with the signed-in person's own token, and the rule that a kind a
person may not read is named rather than shown.

## Phases

### Phase 0: decide (ADR-0003 to ADR-0005)

- [ ] **ADR-0003, the framework's shape and home**: the four layers and
      their boundaries; ES modules or one classic script; how a page with
      no server loads it; where it lives while it settles (this repo) and
      after (a repo of its own under Recess, vendored back as one file so
      `cargo build` still needs no node); its name.
- [ ] **ADR-0004, the demo file format**: the cue vocabulary, how time works
      (durations, `after`, what "step" means), what a scrub must be able to
      undo, and how a set declares shapes.
- [ ] **ADR-0005, authoring**: the three steps above, what edit mode may
      write back to a file and how (a file the page cannot write is
      downloaded or copied, never silently lost), and where edit mode stops.
- [ ] Decide what `--demo` becomes: stay a Rust script through the live
      event stream (it exercises the real pages, which a recorded GIF needs),
      with the framework's demos as a second, serverless kind.
- [ ] Write the OpenBao PKI demo as a storyboard first (acts, scenes,
      captions, on paper), from banlieue's x509pop install, so the format is
      shaped by a real story and not by the code that exists.

### Phase A: the stage, split in place

- [ ] Move the generic half of `theatre.js` into `assets/theatre/stage.js`
      and the mediatore set into `assets/theatre/set-mediatore.js`. The
      three views load both and behave exactly as before.
- [ ] Nothing in the stage names mediatore, a station or `recess.layout`:
      the layout key and the canvas are passed in.
- [ ] A frame-rate check on a burst of thousands of events and on an idle
      page, before and after: frames stay on demand (`wake`), and nothing
      reads layout per event.
- [ ] `src/web.rs` serves the new files; `make record` output is unchanged.

### Phase B: the graph

- [ ] One store (`snapshot`/`put`/`del`/`note`), one node map (persist, ease,
      fade), one label layer, in the framework. `admin.js` and
      `kubernetes.js` drop their copies.
- [ ] Relations as data: owner reference, field reference, selector.
      `kubernetes.js`'s owner links are the first to move.
- [ ] Layouts as named functions over the graph: rooms by namespace (what
      `kubernetes.js` does), tiers, a ring. Dragged positions still save.

### Phase C: the director

- [ ] The timeline: acts, scenes, cues; play, pause, step, scrub; reduced
      motion honoured (a scene's end state, no tween).
- [ ] `agentsandbox.js` keeps deriving its act from live state, but hands
      the act to the framework's director instead of its own.
- [ ] The player: a static page that plays a demo file with nothing but the
      framework and the file: no server, no cookie, opens from disk. Step by
      cue, scene and act; the place in the address bar; reload on change.
- [ ] The builder (`demo().act().scene()...`), producing exactly the file
      format, with a test that a built demo and its written form are equal.
- [ ] Errors that name the act, the scene and the cue.

### Phase D: directing on the stage

- [ ] Edit mode in the player: place actors by dragging, keep a camera pose
      for the current scene, add and reorder scenes, write the result back.
- [ ] A person who has not seen the code builds a three-scene demo from the
      guide's first page alone. What they trip on is fixed in the framework
      or the guide before the next phase.

### Phase E: prove it on Recess

- [ ] **The OpenBao PKI demo**, from phase 0's storyboard, played from a
      data file. Every name and address in it is a placeholder (RFC 2606,
      RFC 5737).
- [ ] **A live view of a controller theatre has no code for** (banlieue's
      `Provider`, `VirtualMachine` and pools are the obvious one), made from
      a kinds-and-relations description alone.
- [ ] **The mediatore claim as a demo file**, beside the Rust `--demo`.
- [ ] Whatever any of them needed that the framework lacked goes back into
      the framework, not into the demo.

### Phase F: move it out

- [ ] Only after phase E: the framework to its own repo, versioned, with
      theatre, banlieue and mediatore vendoring a pinned copy.
- [ ] The guide: a first demo in ten lines, then scenes and acts, then a
      set of your own, then a live view. Every page ends in something that
      plays, and the Recess examples are linked from each.
- [ ] A gallery page: the Recess demos, playable in the browser.
- [ ] Recording: `scripts/record-*.mjs` can capture any demo file to GIF and
      MP4, not just theatre's three views.

## Risks

- **Regressing the views.** Phase A touches every 3D page. The recordings in
  `docs/media` and the frame-rate check are the gate, and each phase lands
  on its own.
- **A format shaped by one story.** Two consumers before the move
  (phase E) is the guard; the format is not frozen until then.
- **Edit mode growing into an editor.** ADR-0005 draws the line: positions,
  camera poses and scene order by hand, everything else typed.
- **Growing a toolchain.** No bundler, no npm dependency, no TypeScript
  build. If that is ever wanted, it is its own ADR.
- **A generic view that leaks.** A description-driven live view must not
  become a way to show what a person may not read. Authorization stays in
  theatre's Rust side; the framework only draws what it is sent.

## Out of scope

- A general 3D engine: no meshes, textures or WebGL. It is a wireframe
  renderer on a 2D canvas, and that is the look.
- Replacing theatre's Rust server or its sign-in.
- A general visual editor (a timeline with keyframes, a property panel).
  Edit mode places actors, keeps camera poses and orders scenes; the file
  stays the interface.
