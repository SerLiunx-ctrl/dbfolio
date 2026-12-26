import { tr } from "../../i18n";
export const TEMPLATE_VARIABLES = [
  {group:tr("标识"), token:'{uuid}', label:tr("随机 UUID"), help:tr("每条记录生成新 UUID，不受种子影响；同一行各文本字段共享。")},
  {group:tr("标识"), token:'{uuid32}', label:tr("紧凑 UUID"), help:tr("同一行 UUID 去除连字符后的 32 位形式。")},
  {group:tr("标识"), token:'{run_id}', label:tr("任务批次号"), help:tr("一次生成任务共享一个随机标识；重新生成时改变。")},
  {group:tr("标识"), token:'{seeded_uuid}', label:tr("可复现 UUID"), help:tr("受种子影响，相同方案再次运行可能与已有数据重复。")},
  {group:tr("序号与参数"), token:'{n}', label:tr("行号"), help:tr("从 1 开始，跨 AI 请求批次连续编号。")},
  {group:tr("序号与参数"), token:'{n:6}', label:tr("补零行号"), help:tr("例如 000001；宽度支持 1–20，超出宽度不截断。")},
  {group:tr("序号与参数"), token:'${prefix}', label:tr("方案参数"), help:tr("引用“方案参数”中的 prefix；参数值不会再次展开。")},
  {group:tr("时间"), token:'{date:yyyyMMdd}', label:tr("日期"), help:tr("任务开始时的 UTC 日期；还支持 yyyy-MM-dd、HHmmss、yyyyMMddHHmmss。")},
  {group:tr("时间"), token:'{timestamp}', label:tr("秒时间戳"), help:tr("任务开始时间，整个任务固定。")},
  {group:tr("时间"), token:'{timestamp_ms}', label:tr("毫秒时间戳"), help:tr("任务开始时间，整个任务固定；单独使用不能保证唯一。")},
  {group:tr("随机值"), token:'{int:1:100}', label:tr("随机整数"), help:tr("闭区间，支持 64 位整数；受种子影响，可能重复。")},
  {group:tr("随机值"), token:'{hex:8}', label:tr("十六进制串"), help:tr("长度 1–128，受种子影响，可能重复。")},
  {group:tr("随机值"), token:'{alnum:12}', label:tr("字母数字串"), help:tr("长度 1–128，受种子影响，可能重复。")},
];
export const TEMPLATE_PRESETS = [
  {label:tr("用户缓存键"), pattern:'system:user:{uuid}'},
  {label:tr("批次与序号"), pattern:'test:{run_id}:{n:6}'},
  {label:tr("订单编号"), pattern:'ORD-{date:yyyyMMdd}-{uuid32}'},
  {label:tr("带参数前缀"), pattern:'${prefix}:{uuid}'},
  {label:tr("文件名"), pattern:'sample-{date:yyyyMMddHHmmss}-{n:6}.json'},
];
