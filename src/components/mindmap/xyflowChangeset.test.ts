import { describe, expect, it } from "vitest";
import { EdgeChangeset, NodeChangeset, type Edge, type Node } from "@xyflow/react";

describe("@xyflow/react v13 changesets", () => {
  it("applies bundled node changes (position/select/remove) like the mindmap handlers", () => {
    const nodes: Node[] = [
      { id: "a", position: { x: 0, y: 0 }, data: { label: "A" } },
      { id: "b", position: { x: 10, y: 10 }, data: { label: "B" }, selected: false },
    ];
    const changes = new NodeChangeset<Node>([
      { id: "b", type: "position", position: { x: 42, y: 24 } },
      { id: "a", type: "select", selected: true },
    ]);
    expect(changes.getByType("remove")).toHaveLength(0);
    const next = changes.applyTo(nodes);
    expect(next[0].selected).toBe(true);
    expect(next[1].position).toEqual({ x: 42, y: 24 });
    // Original array is not mutated; applying twice is deterministic.
    expect(nodes[1].position).toEqual({ x: 10, y: 10 });
    expect(changes.applyTo(nodes)[1].position).toEqual({ x: 42, y: 24 });

    const removal = new NodeChangeset<Node>([{ id: "a", type: "remove" }]);
    expect(removal.getByType("remove")).toHaveLength(1);
    expect(removal.applyTo(nodes).map((node) => node.id)).toEqual(["b"]);
  });

  it("applies bundled edge changes including reconnect/replace", () => {
    const edges: Edge[] = [
      { id: "e1", source: "a", target: "b", selected: false },
      { id: "e2", source: "b", target: "c" },
    ];
    const changes = new EdgeChangeset<Edge>([
      { id: "e1", type: "select", selected: true },
      { id: "e2", type: "remove" },
    ]);
    expect(changes.getByType("remove")).toHaveLength(1);
    const next = changes.applyTo(edges);
    expect(next).toHaveLength(1);
    expect(next[0].id).toBe("e1");
    expect(next[0].selected).toBe(true);

    const replacement = new EdgeChangeset<Edge>([
      { id: "e1", type: "replace", item: { id: "e1", source: "a", target: "c" } },
    ]);
    expect(replacement.getByType("remove")).toHaveLength(0);
    expect(replacement.applyTo(edges)[0].target).toBe("c");
  });
});
