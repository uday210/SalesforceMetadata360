import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  Handle,
  Position,
  MarkerType,
  ReactFlowProvider,
  useReactFlow,
} from 'reactflow';
import dagre from '@dagrejs/dagre';
import 'reactflow/dist/style.css';
import { toPng } from 'html-to-image';
import ConfirmDialog from './ConfirmDialog.jsx';
import SearchableSelect from './SearchableSelect.jsx';
import { api, download } from '../api';

const FIELD_TYPES = ['Text', 'TextArea', 'Number', 'Currency', 'Checkbox', 'Date', 'DateTime', 'Email', 'Phone', 'Url', 'Picklist', 'Lookup'];
const NEEDS_VALUES = ['Picklist', 'MultiselectPicklist'];
const NEEDS_REF = ['Lookup', 'MasterDetail'];
const withC = (n) => (/__c$/i.test((n || '').trim()) ? n.trim() : `${(n || '').trim()}__c`);

const SchemaCtx = createContext(null);

function ObjectNode({ id, data }) {
  const ctx = useContext(SchemaCtx);
  return (
    <div className={`obj-node ${data.isNew ? '' : 'existing'}`}>
      <Handle type="target" position={Position.Left} title="Parent side — referenced by the relationship" />
      <span className="handle-cap left" title="This side is the parent (master)">◀ parent</span>
      <div className="obj-head">
        <input
          className="nodrag obj-title"
          value={data.label}
          placeholder="Label"
          onChange={(e) => ctx.updateNode(id, { label: e.target.value, apiName: data.apiTouched ? data.apiName : e.target.value })}
        />
        <button className="nodrag link danger" title="Remove object" onClick={() => ctx.removeNode(id)}>
          ✕
        </button>
      </div>
      <div className="obj-sub">
        {data.isNew ? (
          <input
            className="nodrag"
            value={data.apiName}
            placeholder="API name"
            onChange={(e) => ctx.updateNode(id, { apiName: e.target.value, apiTouched: true })}
          />
        ) : (
          <div className="nodrag" style={{ flex: 1 }}>
            <SearchableSelect
              options={ctx.orgObjects}
              value={data.apiName}
              onChange={(v) => ctx.loadExistingFields(id, v)}
              placeholder={ctx.orgObjects.length ? 'Pick existing object…' : 'Loading org objects…'}
            />
          </div>
        )}
        <label className="nodrag mini">
          <input
            type="checkbox"
            checked={!data.isNew}
            onChange={(e) => ctx.updateNode(id, { isNew: !e.target.checked })}
          />
          existing
        </label>
      </div>

      {data.isNew && (
        <>
          <div className="obj-fields nowheel">
            {data.fields.map((f) => (
              <div className="obj-field" key={f.fid}>
                <input
                  className="nodrag"
                  value={f.label}
                  placeholder="Field label"
                  onChange={(e) =>
                    ctx.updateField(id, f.fid, {
                      label: e.target.value,
                      name: f.nameTouched ? f.name : e.target.value,
                    })
                  }
                />
                <input
                  className="nodrag"
                  value={f.name}
                  placeholder="API name"
                  onChange={(e) => ctx.updateField(id, f.fid, { name: e.target.value, nameTouched: true })}
                />
                <div className="field-row2">
                  <select className="nodrag" value={f.type} onChange={(e) => ctx.updateField(id, f.fid, { type: e.target.value })}>
                    {FIELD_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <label className="nodrag mini" title="Required">
                    <input type="checkbox" checked={!!f.required} onChange={(e) => ctx.updateField(id, f.fid, { required: e.target.checked })} />
                    req
                  </label>
                  <button className="nodrag link danger" onClick={() => ctx.removeField(id, f.fid)}>
                    ✕
                  </button>
                </div>
                {NEEDS_VALUES.includes(f.type) && (
                  <input
                    className="nodrag values"
                    value={f.picklistValues || ''}
                    placeholder="value1 | value2"
                    onChange={(e) => ctx.updateField(id, f.fid, { picklistValues: e.target.value })}
                  />
                )}
                {NEEDS_REF.includes(f.type) && (
                  <div className="nodrag values">
                    <SearchableSelect
                      options={ctx.refOptions}
                      value={f.referenceTo || ''}
                      onChange={(v) => ctx.updateField(id, f.fid, { referenceTo: v })}
                      placeholder="refers to object (Account, MyObj__c)…"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
          <button className="nodrag link add-field" onClick={() => ctx.addField(id)}>
            + field
          </button>
        </>
      )}
      {!data.isNew && (
        <div className="obj-fields readonly nowheel">
          {data.loading && <div className="muted mini">loading fields…</div>}
          {(data.fields || []).map((f) => (
            <div className="obj-field-ro" key={f.fid}>
              {f.label} <span className="muted">({f.type}{f.referenceTo ? ` → ${f.referenceTo}` : ''})</span>
            </div>
          ))}
          {!data.loading && !(data.fields || []).length && data.apiName && (
            <div className="muted mini">no fields loaded</div>
          )}
          {!data.apiName && <div className="muted mini">pick an object above</div>}
        </div>
      )}
      <span className="handle-cap right" title="Drag from here: this object becomes the child and gets the relationship field">child ▶</span>
      <Handle type="source" position={Position.Right} title="Child side — holds the lookup / master-detail field" />
    </div>
  );
}

const nodeTypes = { object: ObjectNode };

/** Relationship-aware auto layout: children on the left, parents on the right. */
function layoutNodes(nodes, edges) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 50, ranksep: 110, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));
  nodes.forEach((n) => g.setNode(n.id, { width: n.width || 270, height: n.height || 180 }));
  edges.forEach((e) => g.setEdge(e.source, e.target));
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    return { ...n, position: { x: p.x - (n.width || 270) / 2, y: p.y - (n.height || 180) / 2 } };
  });
}

function Builder({ orgs, baseOrg, ai }) {
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiGenBusy, setAiGenBusy] = useState(false);
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const idRef = useRef(1);
  const wrapRef = useRef(null);

  const { fitView } = useReactFlow();
  const [orgId, setOrgId] = useState('');
  const [orgObjects, setOrgObjects] = useState([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [prod, setProd] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  React.useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  React.useEffect(() => {
    if (!orgId) return;
    api.inventoryObjects(orgId).then((d) => setOrgObjects(d.objects.map((o) => o.name))).catch(() => setOrgObjects([]));
  }, [orgId]);

  const updateNode = useCallback(
    (id, patch) => setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n))),
    [setNodes]
  );
  const removeNode = useCallback(
    (id) => {
      setNodes((ns) => ns.filter((n) => n.id !== id));
      setEdges((es) => es.filter((e) => e.source !== id && e.target !== id));
    },
    [setNodes, setEdges]
  );
  const addField = useCallback(
    (id) =>
      setNodes((ns) =>
        ns.map((n) =>
          n.id === id
            ? {
                ...n,
                data: {
                  ...n.data,
                  fields: [
                    ...n.data.fields,
                    { fid: `f${idRef.current++}`, label: '', name: '', nameTouched: false, type: 'Text', required: false, picklistValues: '', referenceTo: '' },
                  ],
                },
              }
            : n
        )
      ),
    [setNodes]
  );
  const updateField = useCallback(
    (id, fid, patch) =>
      setNodes((ns) =>
        ns.map((n) =>
          n.id === id ? { ...n, data: { ...n.data, fields: n.data.fields.map((f) => (f.fid === fid ? { ...f, ...patch } : f)) } } : n
        )
      ),
    [setNodes]
  );
  const removeField = useCallback(
    (id, fid) =>
      setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, fields: n.data.fields.filter((f) => f.fid !== fid) } } : n))),
    [setNodes]
  );

  const schemaApis = useMemo(
    () => nodes.map((n) => (n.data.isNew ? withC(n.data.apiName) : (n.data.apiName || '').trim())).filter(Boolean),
    [nodes]
  );
  const refOptions = useMemo(() => [...new Set([...schemaApis, ...orgObjects])].sort(), [schemaApis, orgObjects]);

  // Load all fields of a picked existing object (read-only display + relationship detection).
  const loadExistingFields = useCallback(
    async (id, name) => {
      updateNode(id, { apiName: name, label: name, fields: [], loading: true });
      try {
        const d = await api.inventoryFields(orgId, name);
        const fields = d.fields.map((f) => ({
          fid: `f${idRef.current++}`,
          label: f.label,
          name: f.name,
          type: f.type,
          referenceTo: f.referenceTo,
          readOnly: true,
        }));
        updateNode(id, { fields, loading: false });
      } catch {
        updateNode(id, { loading: false });
      }
    },
    [orgId, updateNode]
  );

  const ctx = useMemo(
    () => ({ updateNode, removeNode, addField, updateField, removeField, loadExistingFields, orgObjects, refOptions }),
    [updateNode, removeNode, addField, updateField, removeField, loadExistingFields, orgObjects, refOptions]
  );

  // Auto-draw relationship edges from existing objects' reference fields when
  // both ends are on the canvas.
  React.useEffect(() => {
    const apiToId = {};
    nodes.forEach((n) => (apiToId[apiOf(n.data)] = n.id));
    const candidates = [];
    nodes.forEach((n) => {
      (n.data.fields || []).forEach((f) => {
        const isRef = f.type === 'reference' || f.type === 'Lookup' || f.type === 'MasterDetail';
        if (!isRef || !f.referenceTo) return;
        String(f.referenceTo)
          .split(',')
          .map((s) => s.trim())
          .forEach((ref) => {
            const targetId = apiToId[ref];
            if (targetId && targetId !== n.id) {
              candidates.push({ source: n.id, target: targetId, relName: f.name });
            }
          });
      });
    });
    if (!candidates.length) return;
    setEdges((es) => {
      const has = (s, t, rel) => es.some((e) => e.source === s && e.target === t && e.data?.relName === rel);
      const add = candidates
        .filter((c) => !has(c.source, c.target, c.relName))
        .map((c) => ({
          id: `e${idRef.current++}`,
          source: c.source,
          target: c.target,
          animated: true,
          label: 'Lookup → parent',
          data: { type: 'Lookup', relName: c.relName, auto: true },
          markerEnd: { type: MarkerType.ArrowClosed, width: 20, height: 20 },
        }));
      return add.length ? [...es, ...add] : es;
    });
  }, [nodes]);

  function organize() {
    setNodes((ns) => layoutNodes(ns, edges));
    setTimeout(() => fitView({ padding: 0.2, duration: 300 }), 60);
  }

  function addObject() {
    const id = `o${idRef.current++}`;
    setNodes((ns) => [
      ...ns,
      {
        id,
        type: 'object',
        position: { x: 60 + ns.length * 40, y: 60 + ns.length * 30 },
        data: { label: 'New Object', apiName: 'New_Object', apiTouched: false, isNew: true, fields: [] },
      },
    ]);
  }

  const onConnect = useCallback(
    (params) =>
      setEdges((es) =>
        addEdge(
          {
            ...params,
            animated: true,
            label: 'Lookup → parent',
            data: { type: 'Lookup', relName: '' },
            markerEnd: { type: MarkerType.ArrowClosed, width: 20, height: 20 },
          },
          es
        )
      ),
    [setEdges]
  );

  function setEdgeType(edgeId, type) {
    const label = type === 'MasterDetail' ? 'Master-Detail → master' : 'Lookup → parent';
    setEdges((es) => es.map((e) => (e.id === edgeId ? { ...e, label, data: { ...e.data, type } } : e)));
  }
  function swapEdge(edgeId) {
    setEdges((es) => es.map((e) => (e.id === edgeId ? { ...e, source: e.target, target: e.source } : e)));
  }
  function setEdgeName(edgeId, relName) {
    setEdges((es) => es.map((e) => (e.id === edgeId ? { ...e, data: { ...e.data, relName } } : e)));
  }
  function removeEdge(edgeId) {
    setEdges((es) => es.filter((e) => e.id !== edgeId));
  }

  const nodeById = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, n])), [nodes]);
  const apiOf = (d) => (d.isNew ? withC(d.apiName) : (d.apiName || '').trim());

  function buildPayload() {
    const objects = nodes.map((n) => ({
      apiName: n.data.apiName,
      label: n.data.label,
      isNew: n.data.isNew,
      nameType: 'Text',
      fields: n.data.fields
        .filter((f) => f.label.trim() || (f.name || '').trim())
        .map((f) => ({
          label: f.label,
          name: f.name || f.label,
          type: f.type,
          required: f.required,
          picklistValues: f.picklistValues,
          referenceTo: f.referenceTo,
        })),
    }));
    const relationships = edges
      .map((e) => {
        const child = nodeById[e.source]?.data;
        const parent = nodeById[e.target]?.data;
        if (!child || !parent) return null;
        return {
          childApi: apiOf(child),
          parentApi: apiOf(parent),
          type: e.data?.type || 'Lookup',
          relName: e.data?.relName || parent.label,
          label: parent.label,
        };
      })
      .filter(Boolean);
    return { objects, relationships };
  }

  async function deploy() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const { objects, relationships } = buildPayload();
      const r = await api.deploySchema({ orgId, objects, relationships, confirmProduction: prod });
      setResult(r);
      setConfirm(null);
      setProd(false);
    } catch (e) {
      if (e.data?.needsProductionConfirm) {
        setProd(true);
        setConfirm('prod');
      } else {
        setError(e.message);
        setConfirm(null);
      }
    } finally {
      setBusy(false);
    }
  }

  function exportJson() {
    download('schema.json', JSON.stringify(buildPayload(), null, 2), 'application/json');
  }

  const fileRef = useRef(null);
  function importSchema(payload) {
    const objs = Array.isArray(payload.objects) ? payload.objects : [];
    if (objs.length === 0) throw new Error('No "objects" array in the JSON');
    const newNodes = objs.map((o, i) => ({
      id: `o${idRef.current++}`,
      type: 'object',
      position: { x: 60 + (i % 3) * 300, y: 60 + Math.floor(i / 3) * 280 },
      data: {
        label: o.label || o.apiName || 'Object',
        apiName: o.apiName || o.label || 'Object',
        apiTouched: true,
        isNew: o.isNew !== false,
        nameType: o.nameType || 'Text',
        fields: (o.fields || []).map((f) => ({
          fid: `f${idRef.current++}`,
          label: f.label || f.name || '',
          name: f.name || f.label || '',
          nameTouched: true,
          type: f.type || 'Text',
          required: !!f.required,
          picklistValues: f.picklistValues || '',
          referenceTo: f.referenceTo || '',
        })),
      },
    }));
    const keyToId = {};
    newNodes.forEach((n) => (keyToId[apiOf(n.data)] = n.id));

    // Create lightweight "existing" nodes for relationship targets not in objects.
    const ensureNode = (apiName, idx) => {
      if (keyToId[apiName]) return keyToId[apiName];
      const id = `o${idRef.current++}`;
      newNodes.push({
        id,
        type: 'object',
        position: { x: 700, y: 60 + idx * 160 },
        data: { label: apiName, apiName, apiTouched: true, isNew: false, nameType: 'Text', fields: [] },
      });
      keyToId[apiName] = id;
      return id;
    };

    const newEdges = (payload.relationships || [])
      .map((r, i) => {
        if (!r.childApi || !r.parentApi) return null;
        const source = ensureNode(r.childApi, i);
        const target = ensureNode(r.parentApi, i);
        const type = r.type === 'MasterDetail' ? 'MasterDetail' : 'Lookup';
        return {
          id: `e${idRef.current++}`,
          source,
          target,
          animated: true,
          label: type === 'MasterDetail' ? 'Master-Detail → master' : 'Lookup → parent',
          data: { type, relName: r.relName || '' },
          markerEnd: { type: MarkerType.ArrowClosed, width: 20, height: 20 },
        };
      })
      .filter(Boolean);

    setNodes(newNodes);
    setEdges(newEdges);
    setResult(null);
    setError(null);
  }

  async function generate() {
    if (!aiPrompt.trim()) return;
    setAiGenBusy(true);
    setError(null);
    try {
      const schema = await api.aiSchema(aiPrompt);
      importSchema(schema);
    } catch (e) {
      setError(`AI generation failed: ${e.message}`);
    } finally {
      setAiGenBusy(false);
    }
  }

  function onImportFile(e) {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-importing the same file
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        importSchema(JSON.parse(reader.result));
      } catch (err) {
        setError(`Import failed: ${err.message}`);
      }
    };
    reader.readAsText(file);
  }
  async function exportPng() {
    if (!wrapRef.current) return;
    const dataUrl = await toPng(wrapRef.current, { backgroundColor: getComputedStyle(document.body).backgroundColor });
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = 'schema.png';
    a.click();
  }

  if (!baseOrg) {
    return (
      <section className="panel">
        <p className="muted">Add and select a base org first.</p>
      </section>
    );
  }
  const orgLabel = orgs.find((o) => o.id === orgId)?.label || '';
  const newCount = nodes.filter((n) => n.data.isNew).length;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Schema builder</h2>
        <div className="schema-toolbar">
          <button className="link" onClick={addObject}>+ Object</button>
          <button className="link" onClick={organize} disabled={nodes.length < 2}>⤢ Organize</button>
          <select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>{o.label}{o.isBase ? ' (base)' : ''}</option>
            ))}
          </select>
          <input type="file" accept=".json,application/json" ref={fileRef} onChange={onImportFile} style={{ display: 'none' }} />
          <button className="link" onClick={() => fileRef.current?.click()}>↑ Import JSON</button>
          <button className="link" onClick={exportJson}>↓ JSON</button>
          <button className="link" onClick={exportPng}>↓ PNG</button>
          <button onClick={() => setConfirm('confirm')} disabled={!newCount || busy}>
            Deploy {newCount} object{newCount === 1 ? '' : 's'} → {orgLabel}
          </button>
        </div>
      </div>
      <p className="muted">
        Add objects and fields. To relate them, drag from the <strong>child ▶</strong> dot (right side) to the{' '}
        <strong>◀ parent</strong> dot (left side) of another object — the child gets the relationship field and the
        arrow points at the parent. Choose Lookup vs Master-Detail (and Swap the direction) in Relationships below.
      </p>

      {ai && (
        <div className="ai-gen">
          <input
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && generate()}
            placeholder="✨ Describe a schema and let AI build it — e.g. Invoice with line items and a lookup to Account"
          />
          <button onClick={generate} disabled={aiGenBusy || !aiPrompt.trim()}>
            {aiGenBusy ? 'Generating…' : '✨ Generate'}
          </button>
        </div>
      )}

      <SchemaCtx.Provider value={ctx}>
        <div className="schema-canvas" ref={wrapRef}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            nodeTypes={nodeTypes}
            fitView
          >
            <Background />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>
      </SchemaCtx.Provider>

      {edges.length > 0 && (
        <div className="rel-panel">
          <h3>Relationships</h3>
          <p className="muted">The arrow points at the parent/master. If it's backwards, hit Swap.</p>
          {edges.map((e) => {
            const md = (e.data?.type || 'Lookup') === 'MasterDetail';
            const childRole = md ? 'detail' : 'child';
            const parentRole = md ? 'master' : 'parent';
            return (
              <div className="rel-row" key={e.id}>
                <span>
                  <strong>{nodeById[e.source]?.data.label}</strong>{' '}
                  <span className="muted">({childRole})</span> →{' '}
                  <strong>{nodeById[e.target]?.data.label}</strong>{' '}
                  <span className="muted">({parentRole})</span>
                </span>
                <button className="link" title="Reverse parent/child" onClick={() => swapEdge(e.id)}>
                  ⇄ swap
                </button>
                <select value={e.data?.type || 'Lookup'} onChange={(ev) => setEdgeType(e.id, ev.target.value)}>
                  <option value="Lookup">Lookup</option>
                  <option value="MasterDetail">Master-Detail</option>
                </select>
                <input
                  placeholder="relationship name"
                  value={e.data?.relName || ''}
                  onChange={(ev) => setEdgeName(e.id, ev.target.value)}
                />
                <button className="link danger" onClick={() => removeEdge(e.id)}>remove</button>
              </div>
            );
          })}
        </div>
      )}

      {error && <p className="error">{error}</p>}

      <ConfirmDialog
        open={!!confirm}
        danger={confirm === 'prod'}
        title={confirm === 'prod' ? 'Deploy to PRODUCTION?' : 'Deploy schema'}
        confirmLabel={confirm === 'prod' ? 'Yes, deploy to production' : 'Deploy'}
        busy={busy}
        onConfirm={deploy}
        onCancel={() => { setConfirm(null); setProd(false); }}
      >
        {confirm === 'prod' ? (
          <>⚠️ <strong>{orgLabel}</strong> is a <strong>PRODUCTION</strong> org. Deploy the schema?</>
        ) : (
          <>Deploy {newCount} object(s) + fields + relationships to <strong>{orgLabel}</strong>?</>
        )}
      </ConfirmDialog>

      {result && (
        <div className="schema-result">
          <h3>Result</h3>
          <table className="summary">
            <tbody>
              {[...result.objects.map((r) => ['Object', r]), ...result.fields.map((r) => ['Field', r])].map(([kind, r], i) => (
                <tr key={i}>
                  <td><span className={`chip ${r.success ? 'ok' : 'err'}`}>{r.success ? 'created' : 'failed'}</span></td>
                  <td style={{ width: '100%' }}>
                    <span className="muted">{kind}</span> <code>{r.fullName}</code>
                    {!r.success && <span className="error"> — {r.errors}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function SchemaBuilder(props) {
  return (
    <ReactFlowProvider>
      <Builder {...props} />
    </ReactFlowProvider>
  );
}
