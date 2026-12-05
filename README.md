# Giám sát nhân viên trực Page

Nhân viên đăng nhập bằng tài khoản riêng và trả lời khách Messenger ngay trong tool.
Tool ghi lại ai gửi tin nào, online bao lâu, trả lời khách nhanh hay chậm.

## Chạy

```bash
npm install
npm start          # http://localhost:3100
```

- Lần đầu mở trang sẽ hiện màn **tạo tài khoản quản lý**. Sau đó vào trang quản lý → phần *Nhân viên* để thêm tài khoản cho từng người.
- Nhân viên dùng máy khác trong cùng mạng thì mở địa chỉ `http://<IP máy chạy tool>:3100`, khi khởi động server có in ra địa chỉ này.
  Nhân viên ở nơi khác (khác mạng) thì cần đưa tool lên máy chủ hoặc dùng tunnel.
- **Page theo dõi**: mỗi lần khởi động, tool lấy danh sách Page + token từ `data/pages.json` của tool rep hàng loạt
  (đường dẫn đổi được bằng `PAGES_IMPORT` trong `.env`), cộng thêm `FB_PAGE_ID`/`FB_PAGE_TOKEN` nếu có.
  Token cần quyền `pages_messaging`, `pages_read_engagement`. Bật/tắt từng Page ở Thống kê → *Nhân viên & Page*.
- Hộp thư và Thống kê xem từng Page một: chọn Page ở ô trên cùng (mỗi Page ghi kèm số khách đang chờ).
- Thống kê: chọn 1 nhân viên để xem (đang online hay không, giờ online từng ngày, tin gửi, số khách, tốc độ rep)
  và từng tin người đó đã nhắn, khách đã chờ bao lâu. Chọn "Ngoài tool" để xem tin gửi từ Business Suite.

## Số liệu

| Chỉ số | Cách tính |
|---|---|
| Online | Thời gian tab tool đang mở. Trình duyệt gửi tín hiệu mỗi 30 giây. Quá 90 giây không có tín hiệu thì coi như đã offline. |
| Có thao tác | Phần thời gian online mà nhân viên có bấm, gõ hoặc cuộn trong 5 phút gần nhất. |
| Tin đã gửi / Số khách đã nhắn | Đếm theo tin gửi qua tool. |
| Thời gian rep | Từ lúc khách nhắn (tin đầu tiên chưa được trả lời) đến lúc nhân viên trả lời. Nếu khách nhắn lúc nhân viên chưa online thì tính từ lúc nhân viên vào ca. Số tính thẳng từ lúc khách nhắn hiện khi đưa chuột vào. |
| Ngoài tool | Tin Page gửi từ Business Suite, app Meta, tool rep hàng loạt… nên không biết ai gửi. |
| Tự động | Tin Page gửi ngoài tool trong vòng `AUTO_REPLY_MAX_SEC` giây sau tin khách (trả lời tự động). Không tính là đã trả lời. |

## Hạn chế

- Facebook không cho biết admin nào trả lời trên Business Suite. Vì vậy nhân viên phải rep qua tool thì mới tính được cho họ.
- Tool lấy tin mới từ Facebook mỗi `SYNC_SECONDS` giây (không dùng webhook), nên tin khách có thể hiện trễ tối đa chừng ấy giây.
- Hiện chỉ gửi được tin chữ, chưa gửi được ảnh.
- Sau 24 giờ kể từ tin cuối của khách, Facebook chặn gửi tin, trừ khi app được duyệt quyền Human Agent.
- Lần đầu tải một Page đông khách có thể mất vài phút (Facebook trả chậm, ~8 giây cho 25 hội thoại).

## Dữ liệu (`data/`, không đưa lên git)

`pages.json` (Page + token), `users.json` (mật khẩu đã băm bằng scrypt), `sessions.json`, `presence.json` (các phiên online),
`sent.json` (tin gửi qua tool, kèm người gửi), `convs.json` (tin nhắn lấy từ Facebook), `meta.json`.
