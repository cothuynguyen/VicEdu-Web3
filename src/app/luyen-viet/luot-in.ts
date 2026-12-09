import { createClient } from '@supabase/supabase-js';

// Đếm lượt mở hộp thoại in. Hai hàm SQL luyen_viet_tang_luot_in / luyen_viet_xem_luot_in
// chạy với quyền chủ hàm, khách chỉ gọi được hai hàm này, không đọc hay sửa được bảng.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = url && key ? createClient(url, key, { auth: { persistSession: false } }) : null;

async function call(fn: 'luyen_viet_tang_luot_in' | 'luyen_viet_xem_luot_in'): Promise<number | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc(fn);
    return error || typeof data !== 'number' ? null : data;
  } catch {
    return null;
  }
}

export const xemLuotIn = () => call('luyen_viet_xem_luot_in');
export const tangLuotIn = () => call('luyen_viet_tang_luot_in');
