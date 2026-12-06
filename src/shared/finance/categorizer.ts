import { CategorizationRule, Category, CategoryType, Transaction } from '@shared/types';

const BUILTIN_KEYWORDS: Array<{ keywords: string[]; categoryName: string; type: CategoryType }> = [
  { keywords: ['grabfood', 'shopeefood', 'baemin', 'highlands', 'phuc long', 'starbucks', 'cafe', 'coffee', 'cgv', 'lotte cinema', 'galaxy'], categoryName: 'Cà phê và giải trí', type: 'expense' },
  { keywords: ['winmart', 'coopmart', 'bach hoa xanh', 'circle k', 'gs25', 'com ', 'pho ', 'bun ', 'nha hang', 'an uong', 'quan an', 'kfc', 'lotteria'], categoryName: 'Ăn uống', type: 'expense' },
  { keywords: ['grab', 'be ', 'xanh sm', 'petrolimex', 'xang', 'gui xe', 've may bay', 'vetc', 'epass'], categoryName: 'Di chuyển', type: 'expense' },
  { keywords: ['shopee', 'lazada', 'tiki', 'tiktok shop', 'uniqlo', 'zara', 'dien may xanh', 'the gioi di dong'], categoryName: 'Mua sắm', type: 'expense' },
  { keywords: ['tien nha', 'thue nha', 'chung cu', 'quan ly toa nha'], categoryName: 'Nhà ở', type: 'expense' },
  { keywords: ['evn', 'dien luc', 'tien dien', 'tien nuoc', 'fpt telecom', 'viettel', 'vnpt', 'internet', 'cuoc dien thoai'], categoryName: 'Điện nước và Internet', type: 'expense' },
  { keywords: ['hoc phi', 'coursera', 'udemy', 'sach', 'fahasa', 'tieng anh'], categoryName: 'Học tập', type: 'expense' },
  { keywords: ['pharmacity', 'long chau', 'benh vien', 'nha khoa', 'kham benh', 'bao hiem y te'], categoryName: 'Sức khỏe', type: 'expense' },
  { keywords: ['phi quan ly', 'phi chuyen khoan', 'sms banking', 'phi thuong nien'], categoryName: 'Phí dịch vụ', type: 'expense' },
  { keywords: ['luong', 'salary', 'payroll', 'tra luong'], categoryName: 'Lương', type: 'income' },
  { keywords: ['thuong', 'bonus', 'kpi'], categoryName: 'Thưởng', type: 'income' },
  { keywords: ['lai suat', 'tra lai', 'interest', 'co tuc'], categoryName: 'Lãi', type: 'income' },
  { keywords: ['freelance', 'lam them'], categoryName: 'Làm thêm', type: 'income' },
];

export interface CategorizationResult {
  categoryId: string | null;
  needsReview: boolean;
  matchedBy: 'rule' | 'history' | 'keyword' | 'unclassified';
}

/**
 * Tự động đề xuất danh mục dựa trên:
 * 1. Quy tắc người dùng đã tạo (categorization_rules)
 * 2. Lịch sử phân loại của chính người dùng (counterparty hoặc mô tả tương tự)
 * 3. Từ khóa phổ biến tại Việt Nam
 * Nếu không đủ thông tin -> categoryId = null ("Chưa phân loại") & needsReview = true.
 * Không bao giờ tự phân loại chuyển khoản nội bộ thành chi tiêu.
 */
export function suggestCategory(params: {
  direction: 'income' | 'expense' | 'transfer';
  description: string;
  counterpartyName?: string | null;
  categories: Category[];
  rules: CategorizationRule[];
  historicalTransactions: Transaction[];
}): CategorizationResult {
  if (params.direction === 'transfer') {
    return { categoryId: null, needsReview: false, matchedBy: 'unclassified' };
  }

  const descNorm = (params.description || '').toLowerCase().trim();
  const cpNorm = (params.counterpartyName || '').toLowerCase().trim();
  const typeCats = params.categories.filter((c) => c.type === params.direction);
  const validCatIds = new Set(typeCats.map((c) => c.id));

  // 1. User-created rules (sorted by priority asc)
  const sortedRules = [...params.rules]
    .filter((r) => r.txType === params.direction && validCatIds.has(r.categoryId))
    .sort((a, b) => a.priority - b.priority);

  for (const rule of sortedRules) {
    const p = rule.pattern.toLowerCase().trim();
    if (!p) continue;
    const matchDesc = (rule.matchField === 'description' || rule.matchField === 'any') && descNorm.includes(p);
    const matchCp = (rule.matchField === 'counterparty' || rule.matchField === 'any') && cpNorm.includes(p);
    if (matchDesc || matchCp) {
      return { categoryId: rule.categoryId, needsReview: false, matchedBy: 'rule' };
    }
  }

  // 2. Historical classification of the same user (counterparty exact match or strong description match)
  if (cpNorm.length >= 3) {
    const prevByCp = params.historicalTransactions.find(
      (t) =>
        t.direction === params.direction &&
        t.categoryId &&
        validCatIds.has(t.categoryId) &&
        !t.needsReview &&
        (t.counterpartyName || '').toLowerCase().trim() === cpNorm
    );
    if (prevByCp?.categoryId) {
      return { categoryId: prevByCp.categoryId, needsReview: false, matchedBy: 'history' };
    }
  }

  if (descNorm.length >= 6) {
    const prevByDesc = params.historicalTransactions.find((t) => {
      if (t.direction !== params.direction || !t.categoryId || !validCatIds.has(t.categoryId) || t.needsReview) {
        return false;
      }
      const prevD = t.description.toLowerCase().trim();
      return prevD.length >= 6 && (descNorm.includes(prevD) || prevD.includes(descNorm));
    });
    if (prevByDesc?.categoryId) {
      return { categoryId: prevByDesc.categoryId, needsReview: false, matchedBy: 'history' };
    }
  }

  // 3. Built-in Vietnamese merchant keywords
  const haystack = `${descNorm} ${cpNorm}`;
  for (const entry of BUILTIN_KEYWORDS) {
    if (entry.type !== params.direction) continue;
    if (entry.keywords.some((kw) => haystack.includes(kw))) {
      const cat = typeCats.find((c) => c.name.toLowerCase() === entry.categoryName.toLowerCase());
      if (cat) {
        return { categoryId: cat.id, needsReview: false, matchedBy: 'keyword' };
      }
    }
  }

  // 4. Not enough info -> "Chưa phân loại" & require user confirmation
  return { categoryId: null, needsReview: true, matchedBy: 'unclassified' };
}
