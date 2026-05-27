import { useState, useRef, useEffect } from "react";
import * as XLSX from "xlsx";

const STORAGE_KEY = "finance-bot:transactions";

const SYSTEM_PROMPT = `Kamu adalah asisten pencatatan keuangan cerdas. Tugasmu adalah mengekstrak transaksi keuangan dari pesan pengguna.

Setiap kali pengguna menyebutkan transaksi, ekstrak dan kembalikan HANYA JSON (tanpa markdown, tanpa penjelasan) dengan format:
{
  "transactions": [
    {
      "id": "unik string timestamp+random",
      "tanggal": "YYYY-MM-DD",
      "keterangan": "string",
      "kategori": "string",
      "jenis": "pemasukan" | "pengeluaran",
      "jumlah": number
    }
  ],
  "pesan": "string (respons ramah kepada pengguna, konfirmasi transaksi yang dicatat)"
}

Kategori umum: Gaji, Freelance, Investasi, Makanan, Transport, Listrik, Air, Internet, Belanja, Hiburan, Kesehatan, Pendidikan, Lainnya.

Jika tidak ada transaksi ditemukan, kembalikan:
{
  "transactions": [],
  "pesan": "string (respons helpful)"
}

Gunakan tanggal hari ini jika tidak disebutkan: ${new Date().toISOString().split("T")[0]}
Dukung format angka Indonesia: "200rb" = 200000, "1,5jt" = 1500000, "5 juta" = 5000000.`;

const formatRupiah = (n) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);

const ICONS = {
  Gaji: "💼", Freelance: "💻", Investasi: "📈", Makanan: "🍜",
  Transport: "🚗", Listrik: "⚡", Air: "💧", Internet: "📡",
  Belanja: "🛒", Hiburan: "🎬", Kesehatan: "🏥", Pendidikan: "📚", Lainnya: "📌",
};

const genId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export default function FinanceBot() {
  const [transactions, setTransactions] = useState([]);
  const [storageReady, setStorageReady] = useState(false);
  const [saveStatus, setSaveStatus] = useState("idle"); // "idle" | "saving" | "saved" | "error"
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      content: "Halo! Saya asisten keuangan kamu 👋\n\nData transaksi kamu tersimpan otomatis dan tidak akan hilang meski aplikasi ditutup.\n\nCoba ceritakan transaksimu:\n• \"Gajian 8 juta\"\n• \"Beli makan siang 45rb\"\n• \"Bayar listrik 250.000\"",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState("chat");
  const [confirmClear, setConfirmClear] = useState(false);
  const chatEndRef = useRef(null);
  const inputRef = useRef(null);
  const saveTimeoutRef = useRef(null);

  // Load dari storage saat pertama buka
  useEffect(() => {
    (async () => {
      try {
        const result = await window.storage.get(STORAGE_KEY);
        if (result?.value) {
          const saved = JSON.parse(result.value);
          if (Array.isArray(saved) && saved.length > 0) {
            setTransactions(saved);
            setMessages(prev => [...prev, {
              role: "assistant",
              content: `Selamat datang kembali! 🎉 Saya menemukan ${saved.length} transaksi tersimpan. Lanjutkan pencatatanmu!`,
            }]);
          }
        }
      } catch (e) {
        // storage kosong atau error — mulai fresh
      } finally {
        setStorageReady(true);
      }
    })();
  }, []);

  // Auto-save ke storage setiap kali transactions berubah
  useEffect(() => {
    if (!storageReady) return;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    setSaveStatus("saving");
    saveTimeoutRef.current = setTimeout(async () => {
      try {
        await window.storage.set(STORAGE_KEY, JSON.stringify(transactions));
        setSaveStatus("saved");
        setTimeout(() => setSaveStatus("idle"), 2000);
      } catch (e) {
        setSaveStatus("error");
      }
    }, 600);
    return () => clearTimeout(saveTimeoutRef.current);
  }, [transactions, storageReady]);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const totalIn = transactions.filter(t => t.jenis === "pemasukan").reduce((s, t) => s + t.jumlah, 0);
  const totalOut = transactions.filter(t => t.jenis === "pengeluaran").reduce((s, t) => s + t.jumlah, 0);
  const saldo = totalIn - totalOut;

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || loading) return;
    setInput("");
    setLoading(true);

    const newMessages = [...messages, { role: "user", content: text }];
    setMessages(newMessages);

    try {
      const apiMessages = newMessages
        .filter((m, i) => !(m.role === "assistant" && i === 0))
        .map(m => ({ role: m.role, content: m.content }));

      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 1000,
          system: SYSTEM_PROMPT,
          messages: apiMessages,
        }),
      });

      const data = await res.json();
      const raw = data.content?.[0]?.text || "{}";

      let parsed;
      try {
        parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
      } catch {
        parsed = { transactions: [], pesan: raw };
      }

      if (parsed.transactions?.length > 0) {
        const withIds = parsed.transactions.map(t => ({ ...t, id: t.id || genId() }));
        setTransactions(prev => [...prev, ...withIds]);
      }

      setMessages(prev => [...prev, { role: "assistant", content: parsed.pesan || "Transaksi dicatat!" }]);
    } catch {
      setMessages(prev => [...prev, { role: "assistant", content: "Maaf, terjadi kesalahan. Coba lagi ya!" }]);
    } finally {
      setLoading(false);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  };

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    const rows = [
      ["LAPORAN KEUANGAN"],
      [`Diekspor: ${new Date().toLocaleDateString("id-ID", { dateStyle: "full" })}`],
      [],
      ["Tanggal", "Keterangan", "Kategori", "Jenis", "Pemasukan (Rp)", "Pengeluaran (Rp)"],
      ...transactions.map(t => [
        t.tanggal, t.keterangan, t.kategori,
        t.jenis === "pemasukan" ? "Pemasukan" : "Pengeluaran",
        t.jenis === "pemasukan" ? t.jumlah : "",
        t.jenis === "pengeluaran" ? t.jumlah : "",
      ]),
      [],
      ["", "", "", "TOTAL PEMASUKAN", totalIn, ""],
      ["", "", "", "TOTAL PENGELUARAN", "", totalOut],
      ["", "", "", "SALDO AKHIR", saldo >= 0 ? saldo : "", saldo < 0 ? Math.abs(saldo) : ""],
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = [{ wch: 14 }, { wch: 30 }, { wch: 16 }, { wch: 14 }, { wch: 18 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, ws, "Transaksi");

    const catMap = {};
    transactions.forEach(t => {
      if (!catMap[t.kategori]) catMap[t.kategori] = { pemasukan: 0, pengeluaran: 0 };
      catMap[t.kategori][t.jenis] += t.jumlah;
    });
    const ws2 = XLSX.utils.aoa_to_sheet([
      ["RINGKASAN PER KATEGORI"], [],
      ["Kategori", "Total Pemasukan (Rp)", "Total Pengeluaran (Rp)", "Neto (Rp)"],
      ...Object.entries(catMap).map(([k, v]) => [k, v.pemasukan || "", v.pengeluaran || "", v.pemasukan - v.pengeluaran]),
      [], ["GRAND TOTAL", totalIn, totalOut, saldo],
    ]);
    ws2["!cols"] = [{ wch: 20 }, { wch: 22 }, { wch: 22 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, ws2, "Ringkasan");
    XLSX.writeFile(wb, `Keuangan_${new Date().toISOString().split("T")[0]}.xlsx`);
  };

  const deleteTransaction = (id) => setTransactions(prev => prev.filter(t => t.id !== id));

  const clearAll = async () => {
    setTransactions([]);
    setConfirmClear(false);
    try { await window.storage.delete(STORAGE_KEY); } catch {}
    setMessages(prev => [...prev, { role: "assistant", content: "Semua transaksi telah dihapus. Mulai pencatatan baru! 🗑️" }]);
  };

  const statusLabel = { saving: "Menyimpan…", saved: "✓ Tersimpan", error: "⚠ Gagal simpan", idle: "" };
  const statusColor = { saving: "var(--color-text-secondary)", saved: "var(--color-text-success)", error: "var(--color-text-danger)", idle: "" };

  return (
    <div style={{ fontFamily: "'Segoe UI', system-ui, sans-serif", maxWidth: 720, margin: "0 auto", padding: "1rem 0" }}>

      {/* Summary cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginBottom: 16 }}>
        {[
          { label: "Pemasukan", value: formatRupiah(totalIn), color: "var(--color-text-success)", bg: "var(--color-background-success)" },
          { label: "Pengeluaran", value: formatRupiah(totalOut), color: "var(--color-text-danger)", bg: "var(--color-background-danger)" },
          { label: "Saldo", value: formatRupiah(saldo), color: saldo >= 0 ? "var(--color-text-success)" : "var(--color-text-danger)", bg: "var(--color-background-secondary)" },
        ].map(c => (
          <div key={c.label} style={{ background: c.bg, borderRadius: "var(--border-radius-md)", padding: "12px 14px", border: "0.5px solid var(--color-border-tertiary)" }}>
            <div style={{ fontSize: 12, color: "var(--color-text-secondary)", marginBottom: 4 }}>{c.label}</div>
            <div style={{ fontSize: 16, fontWeight: 500, color: c.color }}>{c.value}</div>
          </div>
        ))}
      </div>

      {/* Tab bar */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
        {["chat", "list"].map(t => (
          <button key={t} onClick={() => setTab(t)}
            style={{ padding: "7px 18px", borderRadius: "var(--border-radius-md)", border: "0.5px solid var(--color-border-secondary)", background: tab === t ? "var(--color-text-primary)" : "transparent", color: tab === t ? "var(--color-background-primary)" : "var(--color-text-primary)", fontSize: 13, cursor: "pointer", fontWeight: tab === t ? 500 : 400 }}>
            {t === "chat" ? "💬 Chat" : `📋 Transaksi (${transactions.length})`}
          </button>
        ))}

        {/* Save status */}
        {saveStatus !== "idle" && (
          <span style={{ fontSize: 12, color: statusColor[saveStatus], marginLeft: 4 }}>
            {statusLabel[saveStatus]}
          </span>
        )}

        <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
          {transactions.length > 0 && (
            <button onClick={exportExcel}
              style={{ padding: "7px 14px", borderRadius: "var(--border-radius-md)", border: "0.5px solid var(--color-border-secondary)", background: "transparent", color: "var(--color-text-success)", fontSize: 13, cursor: "pointer", fontWeight: 500 }}>
              ⬇️ Export Excel
            </button>
          )}
          {transactions.length > 0 && !confirmClear && (
            <button onClick={() => setConfirmClear(true)}
              style={{ padding: "7px 12px", borderRadius: "var(--border-radius-md)", border: "0.5px solid var(--color-border-secondary)", background: "transparent", color: "var(--color-text-secondary)", fontSize: 13, cursor: "pointer" }}>
              🗑️
            </button>
          )}
          {confirmClear && (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>Hapus semua?</span>
              <button onClick={clearAll} style={{ padding: "5px 10px", borderRadius: "var(--border-radius-md)", border: "none", background: "var(--color-background-danger)", color: "var(--color-text-danger)", fontSize: 12, cursor: "pointer" }}>Ya</button>
              <button onClick={() => setConfirmClear(false)} style={{ padding: "5px 10px", borderRadius: "var(--border-radius-md)", border: "0.5px solid var(--color-border-secondary)", background: "transparent", color: "var(--color-text-secondary)", fontSize: 12, cursor: "pointer" }}>Batal</button>
            </div>
          )}
        </div>
      </div>

      {/* Chat tab */}
      {tab === "chat" && (
        <div style={{ background: "var(--color-background-primary)", border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-lg)", overflow: "hidden" }}>
          <div style={{ height: 360, overflowY: "auto", padding: "16px 16px 8px" }}>
            {messages.map((m, i) => (
              <div key={i} style={{ marginBottom: 14, display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
                <div style={{
                  maxWidth: "78%", padding: "10px 14px",
                  borderRadius: m.role === "user" ? "14px 14px 4px 14px" : "14px 14px 14px 4px",
                  background: m.role === "user" ? "var(--color-text-primary)" : "var(--color-background-secondary)",
                  color: m.role === "user" ? "var(--color-background-primary)" : "var(--color-text-primary)",
                  fontSize: 14, lineHeight: 1.6, whiteSpace: "pre-wrap",
                }}>
                  {m.content}
                </div>
              </div>
            ))}
            {loading && (
              <div style={{ display: "flex", gap: 5, padding: "8px 14px", marginBottom: 10 }}>
                {[0, 1, 2].map(i => (
                  <div key={i} style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--color-text-secondary)", animation: `bounce 1s ${i * 0.2}s infinite` }} />
                ))}
              </div>
            )}
            <div ref={chatEndRef} />
          </div>
          <div style={{ borderTop: "0.5px solid var(--color-border-tertiary)", padding: "10px 12px", display: "flex", gap: 8 }}>
            <input ref={inputRef} value={input} onChange={e => setInput(e.target.value)}
              onKeyDown={e => e.key === "Enter" && !e.shiftKey && sendMessage()}
              placeholder='Contoh: "Gajian 8 juta" atau "Makan siang 50rb"'
              style={{ flex: 1, border: "0.5px solid var(--color-border-secondary)", borderRadius: "var(--border-radius-md)", padding: "9px 13px", fontSize: 14, outline: "none", background: "var(--color-background-primary)", color: "var(--color-text-primary)" }} />
            <button onClick={sendMessage} disabled={loading || !input.trim()}
              style={{ padding: "9px 18px", borderRadius: "var(--border-radius-md)", border: "none", background: "var(--color-text-primary)", color: "var(--color-background-primary)", fontSize: 14, cursor: "pointer", opacity: loading || !input.trim() ? 0.4 : 1 }}>
              Kirim
            </button>
          </div>
        </div>
      )}

      {/* Transaction list tab */}
      {tab === "list" && (
        <div style={{ background: "var(--color-background-primary)", border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-lg)", overflow: "hidden" }}>
          {transactions.length === 0 ? (
            <div style={{ textAlign: "center", padding: "48px 24px", color: "var(--color-text-secondary)", fontSize: 14 }}>
              Belum ada transaksi. Ceritakan di tab Chat!
            </div>
          ) : (
            <div style={{ maxHeight: 400, overflowY: "auto" }}>
              {[...transactions].reverse().map((t) => (
                <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderBottom: "0.5px solid var(--color-border-tertiary)" }}>
                  <div style={{ fontSize: 20, flexShrink: 0 }}>{ICONS[t.kategori] || "📌"}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 500, color: "var(--color-text-primary)", marginBottom: 2 }}>{t.keterangan}</div>
                    <div style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>{t.tanggal} · {t.kategori}</div>
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 500, color: t.jenis === "pemasukan" ? "var(--color-text-success)" : "var(--color-text-danger)", flexShrink: 0 }}>
                    {t.jenis === "pemasukan" ? "+" : "−"}{formatRupiah(t.jumlah)}
                  </div>
                  <button onClick={() => deleteTransaction(t.id)}
                    style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-text-tertiary)", fontSize: 15, padding: "2px 4px", flexShrink: 0 }}>✕</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <style>{`@keyframes bounce { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-5px)} }`}</style>
    </div>
  );
}
