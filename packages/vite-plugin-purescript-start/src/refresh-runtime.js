// Runs in the browser under `vite dev`, and stays loaded while other modules are replaced.
import * as Refresh from "/@react-refresh";

const constructors = new Map();

// A value that was created before an edit must still match its constructor after it.
export const keep = (id, create) => {
  if (!constructors.has(id)) constructors.set(id, create());
  return constructors.get(id);
};

const modules = new Map();

// The hooks that a module calls, and the modules it gets custom hooks from. React keeps a
// component's state only while this text stays the same.
const signature = (name, seen = new Set()) => {
  if (seen.has(name) || !modules.has(name)) return "";
  seen.add(name);
  const { hooks, sources } = modules.get(name);
  return [hooks, ...sources.map((source) => signature(source, seen))].join();
};

export const setHooks = (name, hooks, sources) => void modules.set(name, { hooks, sources });

// A factory can create several components with one name. The route that runs the factory
// and the order in which it creates them tell them apart, before and after an edit.
let owner;
const used = new Set();

export const own = (id, create) => {
  used.add(id);
  const previous = owner;
  owner = { id, counts: new Map() };
  try {
    return create();
  } finally {
    owner = previous;
  }
};

// React only matches a new component to an old one if the new one exists when the refresh
// starts, so a route that has rendered creates its components again right away.
export const prepare = (id, create) => {
  if (!used.has(id)) return;
  try {
    own(id, create);
  } catch {
    // Rendering tries again, and shows the error.
  }
};

const ids = new WeakMap();

const register = (module, name, component, { id, counts }) => {
  const key = `${id}/${module}:${name}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
  ids.set(component, `${key}:${counts.get(key)}`);
  Refresh.register(component, ids.get(component));
  Refresh.createSignatureFunctionForTransform()(component, signature(module));
};

const registerMemo = (create) => () => {
  const component = create();
  if (ids.has(component.type)) Refresh.register(component, `${ids.get(component.type)}:memo`);
  return component;
};

// `React.Basic.Hooks` with functions that register the components they create.
export const track = (module, hooks) => {
  const noOwner = { id: "", counts: new Map() };
  // These take type class dictionaries, a name and a render function.
  const wrap = (create, componentOf) => (argument) => {
    const next = create(argument);
    if (typeof argument !== "string") return wrap(next, componentOf);
    return (render) => () => {
      const created = next(render)();
      register(module, argument, componentOf(created), owner ?? noOwner);
      return created;
    };
  };
  const itself = (component) => component;
  return {
    ...hooks,
    // Returns a function from props to an element.
    component: wrap(hooks.component, (toElement) => toElement().type),
    reactComponent: wrap(hooks.reactComponent, itself),
    reactComponentWithChildren: wrap(hooks.reactComponentWithChildren, itself),
    reactComponentFromHook: wrap(hooks.reactComponentFromHook, itself),
    memo: (create) => registerMemo(hooks.memo(create)),
    memo$prime: (equal) => (create) => registerMemo(hooks.memo$prime(equal)(create)),
  };
};
