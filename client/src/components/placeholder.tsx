import { Card, Typography } from 'antd';

/** 里程碑推进期的页面占位（M2 起逐个替换为真实页面） */
export default function PlaceholderPage({ title }: { title: string }) {
  return (
    <Card>
      <Typography.Title level={4}>{title}</Typography.Title>
      <Typography.Text type="secondary">
        该页面属于后续里程碑范围，当前为占位。
      </Typography.Text>
    </Card>
  );
}
