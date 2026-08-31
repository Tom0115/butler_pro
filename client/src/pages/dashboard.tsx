import { Card, Col, Descriptions, Row, Tag, Typography } from 'antd';
import { useAuthStore } from '../store/auth';

/** M1 占位仪表盘：M6 将替换为指标卡片与图表（见 3.7） */
export default function DashboardPage() {
  const user = useAuthStore((s) => s.user);

  return (
    <>
      <Typography.Title level={4}>
        你好，{user?.name}（{user?.role}）
      </Typography.Title>
      <Row gutter={16}>
        <Col span={16}>
          <Card title="首页仪表盘">
            <Typography.Text type="secondary">
              指标卡片与销售趋势图表将在 M6 接入（今日销售额 / 待出库 / 库存预警 / 在途超期）。
            </Typography.Text>
          </Card>
        </Col>
        <Col span={8}>
          <Card title="我的权限">
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="账号">{user?.username}</Descriptions.Item>
              <Descriptions.Item label="角色">{user?.role}</Descriptions.Item>
            </Descriptions>
            <div style={{ marginTop: 8 }}>
              {user?.permissions.map((p) => (
                <Tag key={p}>{p}</Tag>
              ))}
            </div>
          </Card>
        </Col>
      </Row>
    </>
  );
}
