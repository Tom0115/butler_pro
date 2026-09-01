import { useEffect, useState } from 'react';
import { App, Button, Form, Input, Modal, Popconfirm, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { catalogApi } from '../api/product';
import { usePermission } from '../hooks/usePermission';

interface EditShape {
  id: number;
  name: string;
  remark?: string;
}

/**
 * 小集合维护页（品牌/单位同构）。泛型行类型 + 统一最小行接口（id/name），
 * 分支差异（备注列/排序列/保存入参）收敛到泛型内，避免联合类型污染推断。
 */
export function CatalogPage<T extends { id: number; name: string }>({
  title,
  useList,
  columns,
}: {
  title: string;
  useList: (keyword: string) => { data?: { list: T[] }; isFetching: boolean };
  columns: ColumnsType<T>;
}) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('product.manage');

  const [keyword, setKeyword] = useState('');
  const [editing, setEditing] = useState<EditShape | null>(null);
  const [form] = Form.useForm();

  const { data, isFetching } = useList(keyword);

  // 表单回显不能靠 initialValues：form store 在页面存活期间不随弹窗销毁清空，
  // 重开弹窗时旧值会覆盖新 initialValues，导致编辑任何行都回显上一次打开的那条。
  // 官方推荐做法：打开时 resetFields 清残留，再 setFieldsValue 灌入当前行。
  useEffect(() => {
    if (!editing) return;
    form.resetFields();
    form.setFieldsValue({ name: editing.name, remark: editing.remark });
  }, [editing, form]);

  const saveMut = useMutation({
    mutationFn: async (values: { id: number; name: string; remark?: string }) => {
      if (values.id) {
        if (title === '品牌') {
          return catalogApi.brandUpdate({ id: values.id, name: values.name, remark: values.remark });
        }
        return catalogApi.unitUpdate({ id: values.id, name: values.name });
      }
      if (title === '品牌') {
        return catalogApi.brandCreate({ name: values.name, remark: values.remark });
      }
      return catalogApi.unitCreate({ name: values.name });
    },
    onSuccess: () => {
      message.success('保存成功');
      setEditing(null);
      queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
  });
  const deleteMut = useMutation({
    mutationFn: (id: number) =>
      title === '品牌' ? catalogApi.brandDelete({ id }) : catalogApi.unitDelete({ id }),
    onSuccess: () => {
      message.success('删除成功');
      queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
  });

  const actionColumns: ColumnsType<T> = canManage
    ? [
        ...columns,
        {
          title: '操作',
          key: 'actions',
          width: 150,
          render: (_text, record) => (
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
          ),
        },
      ]
    : columns;

  return (
    <div>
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
      <Table rowKey="id" columns={actionColumns} dataSource={data?.list ?? []} loading={isFetching} pagination={false} />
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
            <Input maxLength={title === '品牌' ? 50 : 20} />
          </Form.Item>
          {title === '品牌' && (
            <Form.Item name="remark" label="备注">
              <Input.TextArea rows={2} maxLength={200} />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </div>
  );
}
