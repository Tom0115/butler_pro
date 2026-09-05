import { useEffect, useState } from 'react';
import {
  App,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Tree,
  Typography,
} from 'antd';
import type { DataNode } from 'antd/es/tree';
import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CategoryNode, CategorySaveDto } from '@butler/api-contracts';
import { catalogApi } from '../../api/catalog';
import { usePermission } from '../../hooks/use-permission';

interface EditShape {
  /** 0 = 新建；>0 = 编辑该分类 */
  id: number;
  /** 新建时的父分类（null = 建大类）；编辑时不可改层级 */
  parentId: number | null;
  name: string;
  sortOrder?: number;
}

/** 商品分类维护（两级树，REQUIREMENTS 5.6） */
export default function CategoryPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('product.manage');

  const [keyword, setKeyword] = useState('');
  const [editing, setEditing] = useState<EditShape | null>(null);
  const [form] = Form.useForm<CategorySaveDto>();

  const treeQuery = useQuery({
    queryKey: ['catalog', 'category', keyword],
    queryFn: () => catalogApi.categoryTree({ keyword: keyword || undefined }),
  });
  const tree = treeQuery.data?.list ?? [];

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['catalog', 'category'] });

  const saveMut = useMutation({
    mutationFn: (values: CategorySaveDto & { id: number }) =>
      values.id
        ? catalogApi.categoryUpdate({
            id: values.id,
            name: values.name,
            parentId: values.parentId ?? null,
            sortOrder: values.sortOrder,
          })
        : catalogApi.categoryCreate({
            name: values.name,
            parentId: values.parentId ?? null,
            sortOrder: values.sortOrder,
          }),
    onSuccess: () => {
      message.success('保存成功');
      setEditing(null);
      invalidate();
    },
  });
  const deleteMut = useMutation({
    mutationFn: (id: number) => catalogApi.categoryDelete({ id }),
    onSuccess: () => {
      message.success('删除成功');
      invalidate();
    },
  });

  function toTreeData(nodes: CategoryNode[]): DataNode[] {
    return nodes.map((n) => ({
      key: n.id,
      title: renderTitle(n),
      children: n.children.length
        ? n.children.map((c) => {
            const withChildren: CategoryNode = { ...c, children: [] }; // 子节点补空 children，renderTitle 统一读取
            return {
              key: c.id,
              title: renderTitle(withChildren),
            };
          })
        : undefined,
    }));
  }

  function renderTitle(n: CategoryNode) {
    const isParent = n.children.length > 0 || tree.some((p) => p.id === n.id);
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <span>{n.name}</span>
        {canManage && (
          <span className="cat-actions">
            {isParent && (
              <Button
                type="link"
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditing({ id: 0, parentId: n.id, name: '' });
                }}
              >
                加子类
              </Button>
            )}
            <Button
              type="link"
              size="small"
              onClick={(e) => {
                e.stopPropagation();
                setEditing({
                  id: n.id,
                  parentId: null,
                  name: n.name,
                  sortOrder: n.sortOrder,
                });
              }}
            >
              编辑
            </Button>
            <Popconfirm
              title="确认删除该分类？"
              onConfirm={() => deleteMut.mutate(n.id)}
            >
              <Button
                type="link"
                size="small"
                danger
                onClick={(e) => e.stopPropagation()}
              >
                删除
              </Button>
            </Popconfirm>
          </span>
        )}
      </span>
    );
  }

  function openCreateRoot() {
    setEditing({ id: 0, parentId: null, name: '' });
  }

  // 表单回显不能靠 initialValues：form store 在页面存活期间不随弹窗销毁清空，
  // 重开弹窗时旧值会覆盖新 initialValues（merge(initialValues, store) 中 store 优先），
  // 导致编辑任何分类都回显上一次打开的那条（如“休闲零食”）。
  // 官方推荐做法：打开时 resetFields 清残留，再 setFieldsValue 灌入当前行。
  useEffect(() => {
    if (!editing) return;
    form.resetFields();
    form.setFieldsValue({
      name: editing.name,
      sortOrder: editing.sortOrder,
    });
  }, [editing, form]);

  return (
    <div>
      <Typography.Title level={4}>商品分类</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <Input
          placeholder="名称关键字"
          style={{ width: 200 }}
          allowClear
          value={keyword}
          onChange={(e) => setKeyword(e.target.value || '')}
        />
        {canManage && (
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreateRoot}>
            新增大类
          </Button>
        )}
      </div>
      <Tree
        blockNode
        treeData={toTreeData(tree)}
        defaultExpandAll
        selectable={false}
        showLine
        // 虚拟滚动需要显式高度：不设时 rc-virtual-list 依赖动态测量，
        // 视口异常（内嵌浏览器/缩放）会测出 0 高度导致整棵树不可见
        height={420}
        style={{ maxWidth: 720, overflow: 'auto' }}
      />

      <Modal
        title={
          editing?.id
            ? `编辑分类`
            : editing?.parentId
              ? `新建子分类（父级：${tree.find((n) => n.id === editing.parentId)?.name ?? ''}）`
              : '新建大类'
        }
        open={!!editing}
        onCancel={() => setEditing(null)}
        confirmLoading={saveMut.isPending}
        forceRender
        onOk={() => form.submit()}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) =>
            saveMut.mutate({
              id: editing?.id ?? 0,
              parentId: editing?.parentId ?? null,
              name: values.name,
              sortOrder: values.sortOrder,
            })
          }
        >
          <Form.Item
            name="name"
            label="分类名称"
            rules={[{ required: true, message: '请输入分类名称' }]}
          >
            <Input maxLength={50} />
          </Form.Item>
          <Form.Item name="sortOrder" label="同级排序（小的在前）">
            <InputNumber min={0} precision={0} style={{ width: '100%' }} />
          </Form.Item>
          {editing?.id ? (
            <Typography.Text type="secondary">
              编辑不可变更层级；移动层级请删除后重建。
            </Typography.Text>
          ) : null}
        </Form>
      </Modal>
    </div>
  );
}
