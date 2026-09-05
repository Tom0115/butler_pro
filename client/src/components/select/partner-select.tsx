import { useQuery } from '@tanstack/react-query';
import { Select } from 'antd';
import { partnerApi } from '../../api/partner';

interface PartnerSelectProps {
  value?: number | null;
  onChange?: (value: number | undefined) => void;
  /** 弹窗场景传 open，避免弹窗未开时就拉选项；默认挂载即拉 */
  enabled?: boolean;
  placeholder?: string;
  allowClear?: boolean;
  style?: React.CSSProperties;
}

type CustomerSelectProps = PartnerSelectProps;
type SupplierSelectProps = PartnerSelectProps;

/** 客户下拉（小集合一次拉全，showSearch 本地过滤；散客可留空） */
export function CustomerSelect({
  value,
  onChange,
  enabled = true,
  placeholder,
  allowClear,
  style,
}: CustomerSelectProps) {
  const query = useQuery({
    queryKey: ['partner', 'customer', 'options'],
    queryFn: () => partnerApi.customerList({ page: 1, pageSize: 100 }),
    enabled,
  });
  return (
    <Select
      showSearch
      optionFilterProp="label"
      allowClear={allowClear}
      placeholder={placeholder}
      style={style}
      value={value ?? undefined}
      onChange={(v) => onChange?.(v)}
      loading={query.isFetching}
      options={(query.data?.list ?? []).map((c) => ({ value: c.id, label: c.name }))}
    />
  );
}

/** 供应商下拉（小集合一次拉全，showSearch 本地过滤） */
export function SupplierSelect({
  value,
  onChange,
  enabled = true,
  placeholder,
  allowClear,
  style,
}: SupplierSelectProps) {
  const query = useQuery({
    queryKey: ['partner', 'supplier', 'options'],
    queryFn: () => partnerApi.supplierList({ page: 1, pageSize: 100 }),
    enabled,
  });
  return (
    <Select
      showSearch
      optionFilterProp="label"
      allowClear={allowClear}
      placeholder={placeholder}
      style={style}
      value={value ?? undefined}
      onChange={(v) => onChange?.(v)}
      loading={query.isFetching}
      options={(query.data?.list ?? []).map((s) => ({ value: s.id, label: s.name }))}
    />
  );
}
