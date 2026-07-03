import React, { useEffect, useState } from 'react';
import OrgManager from './components/OrgManager.jsx';
import Comparator from './components/Comparator.jsx';
import DriftDashboard from './components/DriftDashboard.jsx';
import Snapshots from './components/Snapshots.jsx';
import Inventory from './components/Inventory.jsx';
import OrgHealth from './components/OrgHealth.jsx';
import MetaSearch from './components/MetaSearch.jsx';
import DependencyGraph from './components/DependencyGraph.jsx';
import Scheduler from './components/Scheduler.jsx';
import CustomSettingCopy from './components/CustomSettingCopy.jsx';
import OrgTools from './components/OrgTools.jsx';
import ExportTab from './components/ExportTab.jsx';
import BulkFields from './components/BulkFields.jsx';
import AdminTools from './components/AdminTools.jsx';
import CompareUsers from './components/CompareUsers.jsx';
import Convert from './components/Convert.jsx';
import SchemaBuilder from './components/SchemaBuilder.jsx';
import PackageDeploy from './components/PackageDeploy.jsx';
import UpdateTools from './components/UpdateTools.jsx';
import LeadConvert from './components/LeadConvert.jsx';
import Assistant from './components/Assistant.jsx';
import AiQuery from './components/AiQuery.jsx';
import DocGen from './components/DocGen.jsx';
import SessionSummary from './components/SessionSummary.jsx';
import { api } from './api';

const NAV = [
  {
    group: 'Compare',
    items: [
      ['compare', 'Metadata'],
      ['drift', 'Drift dashboard'],
      ['snapshots', 'Snapshots'],
      ['users', 'Users'],
    ],
  },
  {
    group: 'Explore',
    items: [
      ['inventory', 'Inventory'],
      ['search', 'Search'],
      ['deps', 'Dependencies'],
      ['health', 'Org health'],
      ['export', 'Export'],
    ],
  },
  {
    group: 'Build',
    items: [
      ['schema', 'Schema builder'],
      ['fields', 'Add fields'],
      ['update', 'Update / edit'],
      ['clone', 'Clone / Delete'],
      ['deploy', 'Package deploy'],
    ],
  },
  {
    group: 'Security',
    items: [
      ['fls', 'Field permissions'],
      ['convert', 'Profile ⇄ Perm set'],
    ],
  },
  {
    group: 'Data',
    items: [
      ['leads', 'Convert leads'],
      ['customsettings', 'Custom setting data'],
      ['schedules', 'Scheduled jobs'],
    ],
  },
  {
    group: 'AI',
    items: [
      ['assistant', 'Assistant ✨'],
      ['aiquery', 'Ask your data ✨'],
      ['docgen', 'Doc generator ✨'],
    ],
  },
];

export default function App() {
  const [orgs, setOrgs] = useState([]);
  const [dark, setDark] = useState(() => localStorage.getItem('mc-theme') === 'dark');
  const [view, setView] = useState('compare');
  const [requestedType, setRequestedType] = useState(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [recording, setRecording] = useState(false);
  const [sessionSummary, setSessionSummary] = useState(null);

  const refresh = () => api.listOrgs().then((d) => setOrgs(d.orgs)).catch(() => {});

  useEffect(() => {
    refresh();
    api.aiStatus().then((d) => setAiEnabled(d.enabled)).catch(() => {});
    api.recorderStatus().then((d) => setRecording(d.recording)).catch(() => {});
  }, []);

  async function toggleRecording() {
    if (recording) {
      const summary = await api.recorderStop();
      setRecording(false);
      setSessionSummary(summary);
    } else {
      await api.recorderStart();
      setRecording(true);
    }
  }

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('mc-theme', dark ? 'dark' : 'light');
  }, [dark]);

  async function handleAdd(form) {
    await api.addOrg(form);
    await refresh();
  }
  async function handleAddFromCli(body) {
    await api.addFromCli(body);
    await refresh();
  }
  async function handleRemove(id) {
    await api.removeOrg(id);
    await refresh();
  }
  async function handleSetBase(id) {
    await api.setBase(id);
    await refresh();
  }

  const baseOrg = orgs.find((o) => o.isBase) || null;

  function openTypeMatrix(type) {
    setRequestedType({ type });
    setView('compare');
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">🧭 Metadata 360</div>
        <nav className="side-nav">
          {NAV.map(({ group, items }) => (
            <div key={group}>
              <div className="nav-group">{group}</div>
              {items.map(([key, label]) => (
                <button key={key} className={view === key ? 'active' : ''} onClick={() => setView(key)}>
                  {label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button className={`icon-btn rec-btn ${recording ? 'recording' : ''}`} onClick={toggleRecording}>
            {recording ? '■ Stop & summarize' : '● Record session'}
          </button>
          <button className="icon-btn" onClick={() => setDark((d) => !d)} style={{ marginTop: 8 }}>
            {dark ? '☀️ Light' : '🌙 Dark'}
          </button>
        </div>
      </aside>

      <main className="content">
        <div className="content-head">
          {recording && <span className="rec-pill">● Recording</span>}
          {baseOrg ? (
            <span className="base-pill">
              base: <strong>{baseOrg.label}</strong>
            </span>
          ) : (
            <span className="muted">No base org selected</span>
          )}
        </div>

        <OrgManager
          orgs={orgs}
          onAdd={handleAdd}
          onAddFromCli={handleAddFromCli}
          onRemove={handleRemove}
          onSetBase={handleSetBase}
        />

        <div style={{ display: view === 'compare' ? 'block' : 'none' }}>
          <Comparator baseOrg={baseOrg} dark={dark} requestedType={requestedType} ai={aiEnabled} />
        </div>
        {view === 'drift' && <DriftDashboard baseOrg={baseOrg} onOpenType={openTypeMatrix} />}
        {view === 'snapshots' && <Snapshots orgs={orgs} baseOrg={baseOrg} dark={dark} />}
        {view === 'inventory' && <Inventory orgs={orgs} baseOrg={baseOrg} />}
        {view === 'health' && <OrgHealth orgs={orgs} baseOrg={baseOrg} ai={aiEnabled} />}
        {view === 'search' && <MetaSearch orgs={orgs} baseOrg={baseOrg} />}
        {view === 'deps' && <DependencyGraph baseOrg={baseOrg} />}
        {view === 'schedules' && <Scheduler orgs={orgs} baseOrg={baseOrg} />}
        {view === 'users' && <CompareUsers orgs={orgs} baseOrg={baseOrg} />}
        {view === 'clone' && <OrgTools orgs={orgs} baseOrg={baseOrg} />}
        {view === 'deploy' && <PackageDeploy orgs={orgs} baseOrg={baseOrg} ai={aiEnabled} />}
        {view === 'fields' && <BulkFields orgs={orgs} baseOrg={baseOrg} />}
        {view === 'update' && <UpdateTools orgs={orgs} baseOrg={baseOrg} />}
        {view === 'fls' && <AdminTools orgs={orgs} baseOrg={baseOrg} only="access" />}
        {view === 'schema' && <SchemaBuilder orgs={orgs} baseOrg={baseOrg} ai={aiEnabled} />}
        {view === 'convert' && <Convert orgs={orgs} baseOrg={baseOrg} />}
        {view === 'leads' && <LeadConvert orgs={orgs} baseOrg={baseOrg} />}
        {view === 'customsettings' && <CustomSettingCopy orgs={orgs} baseOrg={baseOrg} />}
        {view === 'assistant' && <Assistant baseOrg={baseOrg} aiEnabled={aiEnabled} />}
        {view === 'aiquery' && <AiQuery orgs={orgs} baseOrg={baseOrg} ai={aiEnabled} />}
        {view === 'docgen' && <DocGen orgs={orgs} baseOrg={baseOrg} ai={aiEnabled} />}
        {view === 'export' && <ExportTab orgs={orgs} baseOrg={baseOrg} />}

        <footer className="muted">
          Session IDs are kept in server memory / encrypted on disk — never sent anywhere else.
        </footer>
      </main>

      <SessionSummary summary={sessionSummary} onClose={() => setSessionSummary(null)} />
    </div>
  );
}
