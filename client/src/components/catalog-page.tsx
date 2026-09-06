import { useEffect, useState } from 'react';
import { App, Button, Form, Input, Modal, Popconfirm, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AgTable, type AgTableColumn } from './ag-table';
import { usePermission } from '../hooks/use-permission';
import { useDebounced } from '../hooks/use-debounced';

interface EditShape {
  id: number;
  name: string;
  remark?: string;
}

/** 保存入参：id = 0 表示新建 */
export interface CatalogSavePayload {
  id: number;
  name: string;
  remark?: string;
}

/**
 * 小集合维护页（品牌/单位同构）。泛型行类型 + 统一最小行接口（id/name）；
 * 保存/删除行为由调用方注入（save/remove），组件不感知具体接口——
 * 避免 `title === '品牌'` 式字符串分支决定行为。
 */
export function CatalogPage<T extends { id: number; name: string }>({
  title,
  useList,
  columns,
  nameMaxLength,
  supportsRemark = false,
  save,
  remove,
}: {
  title: string;
  useList: (keyword: string) => { data?: { list: T[] }; isFetching: boolean };
  columns: AgTableColumn<T>[];
  /** 名称输入上限（品牌 50 / 单位 20，与契约一致） */
  nameMaxLength: number;
  /** 是否带备注编辑（品牌有 / 单位无） */
  supportsRemark?: boolean;
  save: (values: CatalogSavePayload) => Promise<unknown>;
  remove: (id: number) => Promise<unknown>;
}) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('product.manage');

  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);
  const [editing, setEditing] = useState<EditShape | null>(null);
  const [form] = Form.useForm();

  const { data, isFetching } = useList(debouncedKeyword);

  // 表单回显不能靠 initialValues：form store 在页面存活期间不随弹窗销毁清空，
  // 重开弹窗时旧值会覆盖新 initialValues，导致编辑任何行都回显上一次打开的那条。
  // 官方推荐做法：打开时 resetFields 清残留，再 setFieldsValue 灌入当前行。
  useEffect(() => {
    if (!editing) return;
    form.resetFields();
    form.setFieldsValue({ name: editing.name, remark: editing.remark });
  }, [editing, form]);

  const saveMut = useMutation({
    mutationFn: (values: CatalogSavePayload) => save(values),
    onSuccess: () => {
      message.success('保存成功');
      setEditing(null);
      queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
  });
  const deleteMut = useMutation({
    mutationFn: (id: number) => remove(id),
    onSuccess: () => {
      message.success('删除成功');
      queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
  });

  const actionColumns: AgTableColumn<T>[] = canManage
    ? [
        ...columns,
        {
          colId: 'actions',
          headerName: '操作',
          width: 150,
          pinned: 'right',
          cellRenderer: (p: ICellRendererParams<T>) => {
            const record = p.data;
            if (!record) return null;
            return (
              <>
                <Button
                  type="link"
                  size="small"
                  onClick={() =>
                    setEditing({
                      id: record.id,
                      name: record.name,
                      remark: (record as { remark?: string | null }).remark ?? undefined,
                    })
                  }
                >
                  编辑
                </Button>
                <Popconfirm title="删除后不可恢复，确认删除？" onConfirm={() => deleteMut.mutate(record.id)}>
                  <Button type="link" size="small" danger>
                    删除
                  </Button>
                </Popconfirm>
              </>
            );
          },
        },
      ]
    : columns;

  return (
    <div className="fill-page">
      <Typography.Title level={4}>{title}管理</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <Input
          placeholder="名称关键字"
          style={{ width: 200 }}
          allowClear
          value={keyword}
          onChange={(e) => setKeyword(e.target.value || '')}
        />
        {canManage && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setEditing({ id: 0, name: '', remark: '' })}
          >
            新增{title}
          </Button>
        )}
      </div>
      <AgTable
        rowKey="id"
        persistenceKey={`catalog.${title}`}
        columns={actionColumns}
        rowData={data?.list}
        loading={isFetching}
      />
      <Modal
        title={editing?.id ? `编辑${title}` : `新增${title}`}
        open={!!editing}
        onCancel={() => setEditing(null)}
        confirmLoading={saveMut.isPending}
        forceRender
        onOk={() => form.submit()}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => saveMut.mutate({ id: editing?.id ?? 0, ...values })}
        >
          <Form.Item
            name="name"
            label="名称"
            rules={[{ required: true, message: `请输入${title}名称` }]}
          >
            <Input maxLength={nameMaxLength} />
          </Form.Item>
          {supportsRemark && (
            <Form.Item name="remark" label="备注">
              <Input.TextArea rows={2} maxLength={200} />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </div>
  );
}
