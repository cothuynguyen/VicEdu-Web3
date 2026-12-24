import { createClient } from '@supabase/supabase-js';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import ViewCounter from './ViewCounter';
import SuKienConsole, { type Song } from './SuKienConsole';
import SuKienScreen from './SuKienScreen';
import { isValidPreview, createPreviewClient } from '@/lib/preview';
import { BRANCHES, branchBySlug } from '@/lib/branches';
import { SITE_URL } from '@/lib/site';

// Kết nối Supabase Server-side (không dùng 'use client' để tối ưu SEO)
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Bài dùng giao diện chia đôi "nhạc + Timeline" thay cho bố cục bài viết thường
const EVENT_CONSOLE_SLUGS = ['nhac-nen-su-kien-'];

// Lấy kho nhạc từ nội dung bài: tên bài (chữ đậm) đứng trước, link ở đoạn sau
function parseSongs(html: string): Song[] {
  const songs: Song[] = [];
  let lastTitle = '';
  let sameTitle = 0;
  for (const m of html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
    const inner = m[1];
    const link = inner.match(/href="([^"]+)"/i);
    if (link) {
      const url = link[1].replace(/&amp;/g, '&');
      sameTitle += 1;
      const base = lastTitle || 'Bài nhạc';
      songs.push({ title: sameTitle > 1 ? `${base} (${sameTitle})` : base, url });
    } else {
      const t = inner
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (t) {
        lastTitle = t;
        sameTitle = 0;
      }
    }
  }
  return songs;
}

type PageProps = {
  params: Promise<{ slug: string }>,
  searchParams: Promise<{ preview?: string; exp?: string; sig?: string; chieu?: string }>
};

// Chế độ Xem trước chỉ bật khi link có chữ ký hợp lệ từ Web 1 (xem src/lib/preview.ts).
// Link cũ dạng ?preview=true không còn mở được bài nháp.
async function resolvePreview(props: PageProps) {
  const { slug } = await props.params;
  const sp = await props.searchParams;
  return { slug, isPreview: isValidPreview(slug, sp) };
}

// cache(): generateMetadata và trang dùng chung 1 lần gọi DB cho mỗi request.
const getArticle = cache(async (slug: string, isPreview: boolean) => {
  const client = isPreview ? createPreviewClient() : supabase;
  if (!client) return null;
  let query = client.from('marketing_articles').select('*').eq('slug', slug);
  if (!isPreview) {
    query = query.eq('status', 'published'); // Chỉ lấy bài đã xuất bản nếu không phải xem trước
  }
  const { data } = await query.single();
  return data;
});

export async function generateMetadata(props: PageProps) {
  const { slug, isPreview } = await resolvePreview(props);
  const article = await getArticle(slug, isPreview);

  if (!article) {
    return {
      title: 'Bài viết không tồn tại - VicEdu',
      description: 'Không tìm thấy bài viết yêu cầu.',
      robots: { index: false, follow: false },
    };
  }

  const title = `${article.title} - Hệ thống Giáo dục VicEdu`;
  const description = article.excerpt || 'Đọc bài viết mới nhất từ Hệ thống giáo dục Anh ngữ và Kỹ năng sống VicEdu';
  return {
    title: isPreview ? `[XEM TRƯỚC] ${title}` : title,
    description,
    alternates: { canonical: `/bai-viet/${article.slug}` },
    // Bản xem trước (có thể là bài nháp) tuyệt đối không cho Google lập chỉ mục
    robots: isPreview ? { index: false, follow: false } : undefined,
    openGraph: {
      title,
      description,
      type: 'article',
      url: `/bai-viet/${article.slug}`,
      images: article.thumbnail_url ? [{ url: article.thumbnail_url }] : [],
    }
  };
}


export default async function ArticleDetailPage(props: PageProps) {
  const { slug, isPreview } = await resolvePreview(props);
  const article = await getArticle(slug, isPreview);

  if (!article) {
    notFound(); // Trả về trang 404 nếu không tìm thấy
  }

  // Cửa sổ "Màn chiếu" của trang nhạc nền sự kiện (chỉ hình, không có khung site)
  if (EVENT_CONSOLE_SLUGS.includes(article.slug) && (await props.searchParams).chieu === '1') {
    return <SuKienScreen />;
  }

  // Cấu hình mã Facebook Pixel (nếu có)
  const fbPixelCode = article.facebook_pixel_id ? `
    !function(f,b,e,v,n,t,s)
    {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
    n.callMethod.apply(n,arguments):n.queue.push(arguments)};
    if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
    n.queue=[];t=b.createElement(e);t.async=!0;
    t.src=v;s=b.getElementsByTagName(e)[0];
    s.parentNode.insertBefore(t,s)}(window, document,'script',
    'https://connect.facebook.net/en_US/fbevents.js');
    fbq('init', '${article.facebook_pixel_id}');
    fbq('track', 'PageView');
  ` : '';

  // A2/A3: nhận diện bài review cơ sở để thêm khối link chéo và dữ liệu có cấu trúc
  const thisBranch = branchBySlug(article.slug);
  const pageUrl = `${SITE_URL}/bai-viet/${article.slug}`;
  const jsonLd: Record<string, unknown>[] = [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: article.title,
      description: article.excerpt || undefined,
      image: article.thumbnail_url || undefined,
      datePublished: article.created_at,
      dateModified: article.updated_at || article.created_at,
      mainEntityOfPage: pageUrl,
      author: { '@type': 'Organization', name: 'Hệ thống Giáo dục VicEdu', url: SITE_URL },
      publisher: { '@type': 'Organization', name: 'Hệ thống Giáo dục VicEdu', url: SITE_URL },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Trang chủ', item: SITE_URL },
        { '@type': 'ListItem', position: 2, name: 'Bài viết', item: `${SITE_URL}/bai-viet` },
        { '@type': 'ListItem', position: 3, name: article.title, item: pageUrl },
      ],
    },
  ];
  if (thisBranch) {
    // Chỉ khai báo thông tin tổ chức có thật (tên, địa chỉ). Không khai báo sao đánh giá.
    jsonLd.push({
      '@context': 'https://schema.org',
      '@type': 'EducationalOrganization',
      name: thisBranch.name,
      url: pageUrl,
      telephone: thisBranch.telephone,
      hasMap: thisBranch.mapsUrl,
      parentOrganization: { '@type': 'Organization', name: 'Hệ thống Giáo dục VicEdu', url: SITE_URL },
      address: {
        '@type': 'PostalAddress',
        streetAddress: thisBranch.streetAddress,
        addressLocality: thisBranch.addressLocality,
        addressRegion: thisBranch.addressRegion,
        addressCountry: 'VN',
      },
    });
  }
  // Thoát ký tự "<" để nội dung bài không thể đóng thẻ script sớm
  const jsonLdText = JSON.stringify(jsonLd).replace(/</g, '\\u003c');

  return (
    <>
      {!isPreview && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText }} />
      )}
      {!isPreview && <ViewCounter slug={article.slug} />}
      {!isPreview && article.facebook_pixel_id && (
        <script dangerouslySetInnerHTML={{ __html: fbPixelCode }} />
      )}
      {isPreview && (
        <div style={{ background: '#fef3c7', color: '#92400e', borderBottom: '1px solid #fcd34d', padding: '10px 20px', textAlign: 'center', fontWeight: 600 }}>
          👁️ Chế độ XEM TRƯỚC: {article.status === 'published' ? 'bài đã xuất bản' : 'bài NHÁP, khách chưa xem được'} · Link hết hạn sau 1 giờ
        </div>
      )}
      {EVENT_CONSOLE_SLUGS.includes(article.slug) ? (
        <SuKienConsole title={article.title} songs={parseSongs(article.content || '')} />
      ) : (
      <div className="container" style={{ padding: '60px 20px', maxWidth: '800px', margin: '0 auto' }}>

        {/* Breadcrumb / Nút quay lại */}
        <div style={{ marginBottom: '30px' }}>
          <Link href="/bai-viet" style={{ color: 'var(--primary)', fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            ← Quay lại trang Bài viết
          </Link>
        </div>

        {/* Header Bài viết */}
        <div style={{ marginBottom: '40px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '15px', marginBottom: '20px' }}>
            <span style={{ background: 'var(--primary-light)', color: 'white', padding: '6px 16px', borderRadius: '20px', fontSize: '0.9rem', fontWeight: 600 }}>
              {article.category}
            </span>
            <span style={{ color: 'var(--text-muted)', fontSize: '1rem' }}>
              {new Date(article.created_at).toLocaleDateString('vi-VN')}
            </span>
          </div>
          
          <h1 style={{ fontSize: '2.5rem', lineHeight: 1.3, color: 'var(--text-main)', marginBottom: '20px' }}>
            {article.title}
          </h1>

          <p style={{ fontSize: '1.2rem', color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: '30px', fontStyle: 'italic' }}>
            {article.excerpt}
          </p>
        </div>

        {/* Ảnh bìa (Hero Image) */}
        {article.thumbnail_url && (
          <div style={{ marginBottom: '50px', borderRadius: '16px', overflow: 'hidden', boxShadow: 'var(--shadow-md)' }}>
            <img 
              src={article.thumbnail_url} 
              alt={article.title} 
              style={{ width: '100%', height: 'auto', display: 'block' }} 
            />
          </div>
        )}

        <article 
          className="article-content"
          dangerouslySetInnerHTML={{ 
            __html: (() => {
              if (!article.content) return '<p>Nội dung đang được cập nhật...</p>';
              let html = article.content.replace(/&nbsp;/g, ' ');
              // Tự động quét và biến các link YouTube bị lỗi (lưu thành thẻ <a>) trở lại thành khung Video (iframe)
              html = html.replace(
                /<a[^>]*href="([^"]*(?:youtube\.com\/embed\/|youtu\.be\/|youtube\.com\/watch\?v=)[^"]+)"[^>]*>.*?<\/a>/gi,
                (match: string, url: string) => {
                  // Đảm bảo url là dạng embed để hiển thị được trong iframe
                  let embedUrl = url;
                  if (url.includes('watch?v=')) {
                    embedUrl = url.replace('watch?v=', 'embed/');
                  } else if (url.includes('youtu.be/')) {
                    embedUrl = url.replace('youtu.be/', 'youtube.com/embed/');
                  }
                  return `<iframe style="width: 100%; aspect-ratio: 16/9; border-radius: 12px; margin: 30px 0; display: block; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1);" src="${embedUrl}" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
                }
              );
              
              // Tự động quét và biến các link Cloudflare Stream (thẻ <a> hoặc <iframe> bị sai) thành khung Video
              html = html.replace(
                /<a[^>]*href="([^"]*cloudflarestream\.com\/[a-zA-Z0-9]+)[^"]*"[^>]*>.*?<\/a>|<iframe[^>]*src="([^"]*cloudflarestream\.com\/[a-zA-Z0-9]+)[^"]*"[^>]*>.*?<\/iframe>/gi,
                (match: string, aUrl: string, iframeUrl: string) => {
                  const baseUrl = aUrl || iframeUrl;
                  return `<iframe style="width: 100%; aspect-ratio: 16/9; border-radius: 12px; margin: 30px 0; display: block; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1);" src="${baseUrl}/iframe" frameborder="0" allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture;" allowfullscreen="true"></iframe>`;
                }
              );
              
              // Tự động quét và biến các link MP3 (lưu thành thẻ <a>) thành Trình phát nhạc (Audio Player)
              html = html.replace(
                /<a[^>]*href="([^"]*\.mp3(?:[?#][^"]*)?)"[^>]*>.*?<\/a>/gi,
                (match: string, mp3Url: string) => {
                  return `<div style="margin: 30px 0; padding: 20px; background: #f8fafc; border-radius: 12px; border: 1px solid #e2e8f0; text-align: center;"><audio controls style="width: 100%; max-width: 500px; outline: none;"><source src="${mp3Url}" type="audio/mpeg">Trình duyệt của bạn không hỗ trợ phát âm thanh.</audio></div>`;
                }
              );
              
              return html;
            })()
          }}
        />
        
        {/* A2: bài review cơ sở → link sang 3 bài review cơ sở còn lại */}
        {thisBranch && (
          <aside style={{ marginTop: '50px', padding: '24px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
            <h2 style={{ fontSize: '1.3rem', marginBottom: '14px' }}>Các cơ sở khác của VicEdu</h2>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '10px' }}>
              {BRANCHES.filter((b) => b.slug !== thisBranch.slug).map((b) => (
                <li key={b.slug}>
                  <Link href={`/bai-viet/${b.slug}`} style={{ color: 'var(--primary)', fontWeight: 600 }}>
                    {b.anchor}
                  </Link>
                  <span style={{ color: 'var(--text-muted)' }}> · {b.streetAddress}, {b.addressLocality}</span>
                </li>
              ))}
            </ul>
          </aside>
        )}

        {/* CSS nhúng cục bộ cho bài viết đẹp hơn */}
        <style dangerouslySetInnerHTML={{__html: `
          .article-content {
            width: 100%;
            overflow-x: hidden;
            overflow-wrap: break-word;
          }
          .article-content img { max-width: 100% !important; height: auto !important; object-fit: contain; border-radius: 12px; margin: 30px 0; display: block; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1); }
          .article-content h1, .article-content h2 { margin-top: 40px; margin-bottom: 20px; font-size: 1.8rem; color: var(--primary-dark); font-weight: 700; line-height: 1.3; }
          .article-content h3, .article-content h4 { margin-top: 30px; margin-bottom: 15px; font-size: 1.4rem; color: var(--text-main); font-weight: 600; line-height: 1.4; }
          .article-content p { margin-bottom: 20px; line-height: 1.8; font-size: 1.1rem; }
          .article-content ul, .article-content ol { margin-bottom: 20px; padding-left: 20px; line-height: 1.8; }
          .article-content li { margin-bottom: 10px; }
          .article-content a { color: var(--primary); text-decoration: underline; }
          .article-content blockquote { border-left: 4px solid var(--primary); padding-left: 20px; font-style: italic; color: var(--text-muted); margin: 30px 0; background: #f8fafc; padding: 15px 15px 15px 20px; border-radius: 0 8px 8px 0; }
          .article-content strong, .article-content b { font-weight: 700; color: #111827; }
        `}} />
      </div>
      )}
    </>
  );
}
