import { chapterPrerequisites, courses, foundationCourseIds, legacyPoints } from "./courses.js";
import * as catalog from "./learning-catalog.js";
import { buildNodePalette } from "./course-palette.js";

const { extraCourses = [], extraChapters, chapterParents = {}, learningNodes, nextSteps, cardConnections = [] } = catalog;

export const statusLabels = {
  seen: "接触过",
  assisted: "提示下完成",
  independent: "独立完成",
  review: "待复习",
  next: "可学下一步",
  unknown: "待确认",
};

const oldStatuses = {
  "待学习": "unknown",
  "看过": "seen",
  "练过": "assisted",
  "独立做会": "independent",
};

const studied = new Set(["seen", "assisted", "independent", "review"]);
const ready = new Set(["seen", "assisted", "independent"]);

function manualStatus(value) {
  return studied.has(value) || value === "unknown" ? value : oldStatuses[value];
}

export function createLearningModel(marks, oldMarks) {
  const nodes = new Map();
  const legacyParents = new Map();
  for (const course of [...courses, ...extraCourses]) {
    nodes.set(course.id, { ...course, kind: "course" });
    for (const [slug, title, points] of course.chapters ?? []) {
      const id = course.id + ":" + slug;
      const outline = points.filter(point => typeof point === "string");
      nodes.set(id, { id, title, outline, parent: course.id, kind: "chapter" });
      for (const point of points) {
        if (typeof point === "number") legacyParents.set(point, id);
      }
    }
  }
  for (const chapter of extraChapters) {
    nodes.set(chapter.id, { ...chapter, parent: chapter.course, kind: "chapter" });
  }
  for (const [id, parent] of Object.entries(chapterParents)) {
    nodes.get(id).parent = parent;
  }

  for (const record of learningNodes) {
    const existing = nodes.get(record.id);
    if (existing) Object.assign(existing, {
      status: record.status, summary: record.summary, date: record.date, source: record.source,
      requires: [...new Set([...(existing.requires ?? []), ...(record.requires ?? [])])],
    });
    else nodes.set(record.id, { ...record, kind: "topic" });
  }

  function ancestors(id) {
    const chain = [];
    const visited = new Set([id]);
    let parent = nodes.get(id)?.parent;
    while (parent && nodes.has(parent) && !visited.has(parent)) {
      chain.push(nodes.get(parent));
      visited.add(parent);
      parent = nodes.get(parent).parent;
    }
    return chain;
  }

  const legacyMatches = new Map();
  for (const [number, parent] of legacyParents) {
    const [title, , description, question] = legacyPoints[number];
    const chapter = nodes.get(parent);
    const match = chapter.title === title ? chapter : learningNodes
      .map(record => nodes.get(record.id))
      .find(node => node.title === title && ancestors(node.id).some(ancestor => ancestor.id === parent));
    if (match) legacyMatches.set(match.id, number);
    if (match || !manualStatus(oldMarks[number])) continue;
    const id = "manual-" + parent + ":" + number;
    nodes.set(id, { id, parent, title, kind: "topic", summary: description, question });
    legacyMatches.set(id, number);
  }

  function statusFor(id) {
    return manualStatus(marks[id]) ?? manualStatus(oldMarks[legacyMatches.get(id)]) ?? nodes.get(id)?.status;
  }

  const suggested = [];
  for (const candidate of nextSteps) {
    if (nodes.has(candidate.id)) continue;
    const alreadyMarked = studied.has(manualStatus(marks[candidate.id]));
    const canStart = candidate.requires?.length && candidate.requires.every(id => ready.has(statusFor(id)));
    if (!alreadyMarked && !canStart) continue;
    const node = { ...candidate, kind: "topic", status: "next" };
    nodes.set(node.id, node);
    if (statusFor(node.id) === "next") suggested.push(node);
  }

  const active = new Set(foundationCourseIds);
  const aggregate = new Map();
  for (const node of nodes.values()) {
    const own = statusFor(node.id);
    if (!studied.has(own) && own !== "next" && own !== "unknown") continue;
    const chain = ancestors(node.id);
    if ((chain.at(-1) ?? node).kind !== "course") continue;
    active.add(node.id);
    for (const parent of chain) {
      active.add(parent.id);
      if (studied.has(own)) aggregate.set(parent.id, "seen");
      else if (own === "next" && !aggregate.has(parent.id)) aggregate.set(parent.id, "next");
    }
  }

  const courseOf = new Map();
  for (const node of nodes.values()) {
    const course = ancestors(node.id).at(-1) ?? node;
    courseOf.set(node.id, course);
    if (node.kind === "chapter" && active.has(course.id)) active.add(node.id);
  }

  const children = new Map();
  const links = [];
  const roots = [];
  const linked = new Set();
  function relationKey(a, b, kind) {
    return JSON.stringify(kind === "association" && b < a ? [kind, b, a] : [kind, a, b]);
  }
  function addLink(a, b, kind) {
    if (a === b || !active.has(a) || !active.has(b)) return;
    const key = relationKey(a, b, kind);
    if (linked.has(key)) return;
    linked.add(key);
    links.push([a, b, kind]);
  }

  for (const node of nodes.values()) {
    if (!active.has(node.id)) continue;
    if (node.parent) {
      if (!children.has(node.parent)) children.set(node.parent, []);
      children.get(node.parent).push(node);
      addLink(node.parent, node.id, "branch");
    } else {
      roots.push(node);
    }
    for (const id of node.requires ?? []) {
      const sameChain = ancestors(node.id).some(parent => parent.id === id);
      if (!sameChain) addLink(id, node.id, "prerequisite");
    }
  }
  for (const [a, b] of chapterPrerequisites) {
    addLink(a, b, "prerequisite");
  }
  for (const [a, b, kind] of cardConnections) {
    if (kind === "prerequisite" && ancestors(b).some(parent => parent.id === a)) continue;
    addLink(a, b, kind);
  }

  function visibleLinks(visible) {
    const branches = [];
    const summaries = new Map();
    const details = new Map();
    const refined = new Set();
    const visibleParent = id => {
      while (id && !visible.has(id)) id = nodes.get(id)?.parent;
      return id;
    };
    for (const [a, b, kind] of links) {
      if (kind === "branch") {
        if (visible.has(a) && visible.has(b)) branches.push([a, b, kind]);
        continue;
      }
      const source = owner(a).id;
      const target = owner(b).id;
      const crossCourse = source !== target;
      const from = crossCourse ? visibleParent(a) : visible.has(a) && a;
      const to = crossCourse ? visibleParent(b) : visible.has(b) && b;
      if (!from || !to || from === to) continue;
      const pair = relationKey(source, target, kind);
      const edge = [from, to, kind];
      if (from === source && to === target) {
        summaries.set(pair, edge);
      } else {
        details.set(relationKey(from, to, kind), edge);
        if (crossCourse) refined.add(pair);
      }
    }
    for (const pair of refined) summaries.delete(pair);
    const relations = [...summaries.values(), ...details.values()];
    const directedPairs = new Set(relations.filter(edge => edge[2] === "prerequisite")
      .map(([a, b]) => relationKey(a, b, "association")));
    // A prerequisite arrow already shows the connection between these endpoints.
    return [...branches, ...relations.filter(([a, b, kind]) =>
      kind !== "association" || !directedPairs.has(relationKey(a, b, kind)))];
  }

  function state(id) {
    return statusFor(id) ?? aggregate.get(id) ?? "unknown";
  }
  function owner(id) {
    return courseOf.get(id);
  }

  const colorConnections = [...chapterPrerequisites, ...cardConnections];
  for (const node of nodes.values()) {
    if (node.status === "next") continue;
    for (const id of node.requires ?? []) colorConnections.push([id, node.id, "prerequisite"]);
  }
  const palette = buildNodePalette(nodes, courseOf, colorConnections);

  return { nodes, roots, links, active, suggested: suggested.filter(node => active.has(node.id)),
    children: id => children.get(id) ?? [], state, statusFor, ancestors, owner, visibleLinks,
    color: id => palette.get(id),
  };
}
