import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Dropdown, Modal, Space, Table, Tabs, message } from 'antd';
import {
  AimOutlined,
  ControlOutlined,
  ExportOutlined,
  ImportOutlined,
  MoreOutlined,
  PlusOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';

import { catTabLabel } from '@/pages/settings/catTabLabel';
import JsonEditor from '@/components/form/JsonEditor';
import TextModal from '@/components/feedback/TextModal';
import { isBalancerLoopbackTag } from '../balancers/balancer-loopback';
import RoutingBasic from './RoutingBasic';
import RouteTester from './RouteTester';
import RuleFormModal from './RuleFormModal';
import type { RoutingRule } from './RuleFormModal';
import RuleCardList from './RuleCardList';
import { useRoutingColumns } from './useRoutingColumns';
import { arrJoin, originalRuleIndex } from './helpers';
import type { RuleRow } from './types';
import type { XraySettingsValue, SetTemplate } from '@/hooks/useXraySetting';
import { RuleObjectSchema, type RuleObject } from '@/schemas/routing';
import { usePointerRowReorder } from '@/hooks/usePointerRowReorder';
import './RoutingTab.css';

interface RoutingTabProps {
  templateSettings: XraySettingsValue | null;
  setTemplateSettings: SetTemplate;
  inboundTags: string[];
  clientReverseTags: string[];
  subscriptionOutboundTags?: string[];
  isMobile: boolean;
}

export default function RoutingTab({
  templateSettings,
  setTemplateSettings,
  inboundTags,
  clientReverseTags,
  subscriptionOutboundTags,
  isMobile,
}: RoutingTabProps) {
  const { t, i18n } = useTranslation();
  const ru = i18n.language.startsWith('ru');
  const [messageApi, messageContextHolder] = message.useMessage();
  const [modal, modalContextHolder] = Modal.useModal();
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RoutingRule | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const rulesContainerRef = useRef<HTMLDivElement>(null);

  const routingScript = templateSettings?.routing?.script ?? '';
  const rules = useMemo(
    () => (templateSettings?.routing?.rules || []) as RoutingRule[],
    [templateSettings?.routing?.rules],
  );
  const rulesRef = useRef(rules);
  const rowsRef = useRef<RuleRow[]>([]);

  const rows: RuleRow[] = useMemo(
    () =>
      rules
        .map((rule, idx) => {
          const r: RuleRow = { key: idx };
          r.enabled = rule.enabled !== false;
          r.domain = arrJoin(rule.domain);
          r.ip = arrJoin(rule.ip);
          r.port = rule.port;
          r.sourcePort = rule.sourcePort;
          r.vlessRoute = rule.vlessRoute;
          r.network = rule.network;
          r.sourceIP = arrJoin(rule.sourceIP);
          r.user = arrJoin(rule.user);
          r.inboundTag = arrJoin(rule.inboundTag);
          r.protocol = arrJoin(rule.protocol);
          if (rule.attrs && typeof rule.attrs === 'object' && !Array.isArray(rule.attrs)) {
            r.attrs = JSON.stringify(rule.attrs, null, 2);
          }
          r.comment = rule.comment || undefined;
          r.outboundTag = rule.outboundTag;
          r.balancerTag = rule.balancerTag;
          return r;
        })
        .filter((r) => {
          const inboundTags = (rules[r.key]?.inboundTag || []) as string[];
          return !inboundTags.some(isBalancerLoopbackTag);
        }),
    [rules],
  );

  useEffect(() => {
    rulesRef.current = rules;
    rowsRef.current = rows;
  });

  const mutate = useCallback(
    (mutator: (next: XraySettingsValue) => void) => {
      setTemplateSettings((prev) => {
        if (!prev) return prev;
        const clone = JSON.parse(JSON.stringify(prev)) as XraySettingsValue;
        mutator(clone);
        return clone;
      });
    },
    [setTemplateSettings],
  );

  const inboundTagOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const push = (tag?: string) => {
      if (!tag || seen.has(tag) || isBalancerLoopbackTag(tag)) return;
      seen.add(tag);
      out.push(tag);
    };
    for (const ib of (templateSettings?.inbounds as Array<{ tag?: string }>) || []) push(ib?.tag);
    for (const tag of inboundTags || []) push(tag);
    for (const ob of templateSettings?.outbounds || []) {
      const obx = ob as {
        reverse?: { tag?: string };
        settings?: { reverse?: { tag?: string }; inboundTag?: string };
      };
      push(obx?.reverse?.tag || obx?.settings?.reverse?.tag || obx?.settings?.inboundTag);
    }
    push((templateSettings?.dns as { tag?: string } | undefined)?.tag);
    for (const s of (templateSettings?.dns as { servers?: Array<{ tag?: string }> } | undefined)
      ?.servers || []) {
      if (typeof s === 'object' && s?.tag) push(s.tag);
    }
    return out;
  }, [templateSettings, inboundTags]);

  const outboundTagOptions = useMemo(() => {
    const out = new Set<string>(['']);
    for (const ob of templateSettings?.outbounds || []) {
      if (ob?.tag) out.add(ob.tag);
    }
    for (const tag of clientReverseTags || []) {
      if (tag) out.add(tag);
    }
    for (const tag of subscriptionOutboundTags || []) {
      if (tag) out.add(tag);
    }
    return [...out];
  }, [templateSettings?.outbounds, clientReverseTags, subscriptionOutboundTags]);

  const balancerTagOptions = useMemo(() => {
    const out: string[] = [''];
    for (const b of (templateSettings?.routing?.balancers as Array<{ tag?: string }>) || []) {
      if (b?.tag) out.push(b.tag);
    }
    return out;
  }, [templateSettings?.routing?.balancers]);

  const [draft, setDraft] = useState('');
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportContent, setExportContent] = useState('');

  function exportRules() {
    setExportContent(JSON.stringify(rules, null, 2));
    setExportOpen(true);
  }

  async function loadRules(files: FileList) {
    if (reading || !files.length) return;
    const file = files[0];
    if (files.length !== 1 || !/\.(json|txt)$/i.test(file.name)) {
      messageApi.error(ru ? 'Выберите один файл .json или .txt' : 'Choose one .json or .txt file');
      return;
    }
    setReading(true);
    try {
      const text = (await file.text()).trim();
      parseRules(text);
      setDraft(text);
    } catch {
      messageApi.error(t('pages.xray.importInvalidJson'));
    } finally {
      setReading(false);
    }
  }

  function importRules() {
    let list: RuleObject[];
    try {
      list = parseRules(draft);
    } catch {
      messageApi.error(t('pages.xray.importInvalidJson'));
      return;
    }
    mutate((tt) => {
      if (!tt.routing) tt.routing = { rules: [] };
      if (!Array.isArray(tt.routing.rules)) tt.routing.rules = [];
      for (const rule of list) tt.routing.rules.push(rule);
    });
    setImportOpen(false);
  }

  function openAdd() {
    setEditingRule(null);
    setEditingIndex(null);
    setRuleModalOpen(true);
  }
  function openEdit(idx: number) {
    const target = originalRuleIndex(rowsRef.current, idx);
    setEditingRule(rulesRef.current[target]);
    setEditingIndex(target);
    setRuleModalOpen(true);
  }
  function onRuleConfirm(rule: Record<string, unknown>) {
    if (JSON.stringify(rule).length <= 3) {
      setRuleModalOpen(false);
      return;
    }
    mutate((tt) => {
      if (!tt.routing) tt.routing = { rules: [] };
      if (!Array.isArray(tt.routing.rules)) tt.routing.rules = [];
      const typed = rule as unknown as RuleObject;
      if (editingIndex == null) tt.routing.rules.push(typed);
      else tt.routing.rules[editingIndex] = typed;
    });
    setRuleModalOpen(false);
  }

  function confirmDelete(idx: number) {
    const target = originalRuleIndex(rowsRef.current, idx);
    modal.confirm({
      title: `${t('delete')} ${t('pages.xray.Routings')} #${idx + 1}?`,
      okText: t('delete'),
      okType: 'danger',
      cancelText: t('cancel'),
      onOk: () =>
        mutate((tt) => {
          tt.routing?.rules?.splice(target, 1);
        }),
    });
  }

  function moveUp(idx: number) {
    if (idx <= 0) return;
    const target = originalRuleIndex(rowsRef.current, idx);
    const prev = originalRuleIndex(rowsRef.current, idx - 1);
    mutate((tt) => {
      const list = tt.routing?.rules;
      if (!list || !list[target] || !list[prev]) return;
      [list[prev], list[target]] = [list[target], list[prev]];
    });
  }
  function moveDown(idx: number) {
    if (idx >= rowsRef.current.length - 1) return;
    const target = originalRuleIndex(rowsRef.current, idx);
    const next = originalRuleIndex(rowsRef.current, idx + 1);
    mutate((tt) => {
      const list = tt.routing?.rules;
      if (!list || !list[target] || !list[next]) return;
      [list[next], list[target]] = [list[target], list[next]];
    });
  }
  function toggleRule(idx: number, enabled: boolean) {
    const target = originalRuleIndex(rowsRef.current, idx);
    mutate((tt) => {
      const list = tt.routing?.rules;
      if (!list || !list[target]) return;
      list[target].enabled = enabled;
    });
  }

  const { drag, onPointerDown: onHandlePointerDown } = usePointerRowReorder({
    containerRef: rulesContainerRef,
    getRowKey: (row) => {
      const key = Number(row.dataset.rowKey);
      // Desktop table keys are original rule indices; mobile cards use visible positions.
      const index = isMobile ? key : rows.findIndex((rule) => rule.key === key);
      return Number.isInteger(index) && index >= 0 && index < rows.length ? index : null;
    },
    onDrop: ({ from, to }) => {
      const fromOrig = originalRuleIndex(rowsRef.current, from);
      const toOrig = originalRuleIndex(rowsRef.current, to);
      mutate((tt) => {
        const list = tt.routing?.rules;
        if (!list) return;
        const [movedItem] = list.splice(fromOrig, 1);
        list.splice(toOrig, 0, movedItem);
      });
    },
  });
  const draggedIndex = drag?.from ?? null;
  const dropTargetIndex = drag?.to ?? null;

  const hasSource = rows.some((r) => r.sourceIP || r.sourcePort || r.vlessRoute);
  const hasBalancer = rows.some((r) => r.balancerTag);

  const desktopColumns = useRoutingColumns({
    isMobile,
    rowsLength: rows.length,
    showSource: hasSource,
    showBalancer: hasBalancer,
    onHandlePointerDown,
    openEdit,
    moveUp,
    moveDown,
    confirmDelete,
    toggleRule,
  });

  const tableScrollX = desktopColumns.reduce((sum, c) => {
    const col = c as { width?: number; hidden?: boolean };
    return col.hidden ? sum : sum + (typeof col.width === 'number' ? col.width : 0);
  }, 0);

  return (
    <>
      {modalContextHolder}
      {messageContextHolder}
      {routingScript.trim() !== '' && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title={t('pages.xray.routingScriptActive', { section: t('pages.xray.basicTemplate') })}
        />
      )}
      <Tabs
        defaultActiveKey="basic"
        items={[
          {
            key: 'basic',
            label: catTabLabel(
              <ControlOutlined aria-hidden />,
              t('pages.xray.basicRouting'),
              isMobile,
            ),
            children: (
              <RoutingBasic
                templateSettings={templateSettings}
                setTemplateSettings={setTemplateSettings}
              />
            ),
          },
          {
            key: 'rules',
            label: catTabLabel(
              <UnorderedListOutlined aria-hidden />,
              t('pages.xray.Routings'),
              isMobile,
            ),
            children: (
              <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
                <Space wrap>
                  <Button type="primary" icon={<PlusOutlined aria-hidden />} onClick={openAdd}>
                    {t('pages.xray.Routings')}
                  </Button>
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [
                        {
                          key: 'import',
                          icon: <ImportOutlined aria-hidden />,
                          label: t('pages.xray.importRules'),
                          onClick: () => {
                            setDraft('');
                            setImportOpen(true);
                          },
                        },
                        {
                          key: 'export',
                          icon: <ExportOutlined aria-hidden />,
                          label: t('pages.xray.exportRules'),
                          disabled: rules.length === 0,
                          onClick: exportRules,
                        },
                      ],
                    }}
                  >
                    <Button icon={<MoreOutlined aria-hidden />}>{t('more')}</Button>
                  </Dropdown>
                </Space>

                <div ref={rulesContainerRef}>
                  {isMobile ? (
                    <RuleCardList
                      rows={rows}
                      draggedIndex={draggedIndex}
                      dropTargetIndex={dropTargetIndex}
                      onHandlePointerDown={onHandlePointerDown}
                      openEdit={openEdit}
                      moveUp={moveUp}
                      moveDown={moveDown}
                      confirmDelete={confirmDelete}
                      toggleRule={toggleRule}
                    />
                  ) : (
                    <Table
                      columns={desktopColumns}
                      dataSource={rows}
                      rowKey={(r) => r.key}
                      pagination={false}
                      scroll={{ x: tableScrollX }}
                      size="small"
                      className="routing-table"
                      onRow={(_record, index) => {
                        const classes: string[] = [];
                        const i = index ?? -1;
                        if (draggedIndex === i) classes.push('row-dragging');
                        if (dropTargetIndex === i && draggedIndex !== i && draggedIndex != null) {
                          classes.push(i > draggedIndex ? 'drop-after' : 'drop-before');
                        }
                        return {
                          className: classes.join(' '),
                        };
                      }}
                    />
                  )}
                </div>
              </Space>
            ),
          },
          {
            key: 'tester',
            label: catTabLabel(<AimOutlined aria-hidden />, t('pages.xray.routeTester'), isMobile),
            children: <RouteTester inboundTags={inboundTagOptions} isMobile={isMobile} />,
          },
        ]}
      />
      <RuleFormModal
        open={ruleModalOpen}
        rule={editingRule}
        inboundTags={inboundTagOptions}
        outboundTags={outboundTagOptions}
        balancerTags={balancerTagOptions}
        onClose={() => setRuleModalOpen(false)}
        onConfirm={onRuleConfirm}
      />
      <Modal
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        title={t('pages.xray.importRules')}
        okText={t('pages.xray.importRules')}
        cancelText={t('cancel')}
        onOk={importRules}
        mask={{ closable: false }}
        closable={!reading}
        keyboard={!reading}
        cancelButtonProps={{ disabled: reading }}
        okButtonProps={{ disabled: reading }}
        destroyOnHidden
      >
        <div
          style={{
            marginBottom: 12,
            padding: 12,
            border: '1px dashed currentColor',
            borderRadius: 8,
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void loadRules(e.dataTransfer.files);
          }}
        >
          <Space wrap>
            <Button
              loading={reading}
              icon={<ImportOutlined aria-hidden />}
              onClick={() => fileInput.current?.click()}
            >
              {ru ? 'Загрузить из файла' : 'Load from file'}
            </Button>
            {ru ? 'или перетащите сюда .json или .txt' : 'or drop a .json or .txt file here'}
          </Space>
          <input
            hidden
            type="file"
            accept=".json,.txt"
            ref={fileInput}
            onChange={(e) => {
              if (e.target.files) void loadRules(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
        <JsonEditor
          value={draft}
          onChange={setDraft}
          readOnly={reading}
          minHeight="240px"
          maxHeight="60vh"
        />
      </Modal>
      <TextModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title={t('pages.xray.exportRules')}
        content={exportContent}
        fileName="routing-rules.json"
        json
      />
    </>
  );
}

function parseRules(text: string): RuleObject[] {
  const data = JSON.parse(text);
  const list: unknown[] = Array.isArray(data)
    ? data
    : (data?.rules ?? data?.routing?.rules ?? [data]);
  if (!Array.isArray(list) || !list.length) throw new Error('Expected routing rules');
  return list.map((item) => {
    const rule = RuleObjectSchema.parse(item);
    if (!rule.outboundTag?.trim() && !rule.balancerTag?.trim())
      throw new Error('Missing routing target');
    // Preserve extension fields that the panel schema does not know about.
    return { ...(item as RuleObject), ...rule };
  });
}
