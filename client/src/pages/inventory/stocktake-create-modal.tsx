import { App, Cascader, Form, Input, Modal, Select, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { stocktakeApi } from '../../api/inventory';
import { catalogApi } from '../../api/catalog';

/** 新建盘点单弹窗（3.4/A8）：范围 = 全部启用商品 / 按分类 */
export function StocktakeCreateModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [createForm] = Form.useForm();

  const categoryQuery = useQuery({
    queryKey: ['catalog', 'category', 'stocktake'],
    queryFn: () => catalogApi.categoryTree({}),
    enabled: open,
  });

  const createMut = useMutation({
    mutationFn: (values: { scope: 'all' | 'category'; categoryId?: number; remark?: string }) =>
      stocktakeApi.stocktakeCreate({
        scope: values.scope,
        categoryId: values.scope === 'category' ? values.categoryId : undefined,
        remark: values.remark?.trim() || null,
      }),
    onSuccess: ({ stocktakeNo }) => {
      message.success(`盘点单已生成（${stocktakeNo}）`);
      onClose();
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  return (
    <Modal
      title="新建盘点单"
      open={open}
      onCancel={onClose}
      confirmLoading={createMut.isPending}
      onOk={() => createForm.submit()}
    >
      <Form
        form={createForm}
        layout="vertical"
        initialValues={{ scope: 'all' }}
        onFinish={(v: { scope: 'all' | 'category'; categoryId?: number; remark?: string }) =>
          createMut.mutate({
            scope: v.scope,
            categoryId: v.categoryId,
            remark: v.remark,
          })
        }
      >
        <Form.Item name="scope" label="盘点范围">
          <Select
            options={[
              { value: 'all', label: '全部启用商品' },
              { value: 'category', label: '按分类' },
            ]}
            onChange={() => createForm.setFieldValue('categoryId', undefined)}
          />
        </Form.Item>
        <Form.Item noStyle shouldUpdate={(a, b) => a.scope !== b.scope}>
          {() =>
            createForm.getFieldValue('scope') === 'category' ? (
              <Form.Item
                name="categoryId"
                label="盘点分类"
                rules={[{ required: true, message: '请选择分类' }]}
              >
                <Cascader
                  placeholder="选择分类"
                  changeOnSelect
                  options={(categoryQuery.data?.list ?? []).map((cat) => ({
                    value: cat.id,
                    label: cat.name,
                    children: cat.children.length
                      ? cat.children.map((c) => ({ value: c.id, label: c.name }))
                      : undefined,
                  }))}
                />
              </Form.Item>
            ) : null
          }
        </Form.Item>
        <Form.Item name="remark" label="备注">
          <Input maxLength={500} placeholder="如：月末盘点" />
        </Form.Item>
      </Form>
      <Typography.Text type="secondary">
        生成时快照当前账面数；期间发生出入库的，确认时按最新账面重算差异。
      </Typography.Text>
    </Modal>
  );
}
