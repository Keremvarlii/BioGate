document.addEventListener('DOMContentLoaded', () => {
    fetchLogs();

    const refreshBtn = document.querySelector('.refresh-btn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', fetchLogs);
    }

    // Sil butonları için event delegation
    const tableBody = document.getElementById('log-table-body');
    if (tableBody) {
        tableBody.addEventListener('click', (e) => {
            const deleteBtn = e.target.closest('button[data-action="delete-log"]');
            if (deleteBtn) {
                logSil(deleteBtn.dataset.id);
            }
        });
    }

    setupAdminSocketListener();
});

function setupAdminSocketListener() {
    if (typeof window.io === 'undefined') return;

    const socket = window.socket || window.io('http://127.0.0.1:5001');
    window.socket = socket;

    socket.on('new_log_created', () => {
        fetchLogs();
    });
}

async function fetchLogs() {
    const tableBody = document.getElementById('log-table-body');
    const token = localStorage.getItem('adminToken');

    if (!token) return;

    tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center;">Loglar yükleniyor...</td></tr>';

    try {
        const response = await fetch('http://127.0.0.1:5001/api/logs', {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            }
        });

        const data = await response.json();

        if (data.success) {
            renderLogs(data.data);
            updateStats(data.data);
        } else {
            tableBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #ef4444;">${data.message}</td></tr>`;
        }
    } catch (error) {
        console.error('Bağlantı hatası:', error);
        tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: #ef4444;">Sunucuya bağlanılamadı. Node.js sunucusunu kontrol edin.</td></tr>';
    }
}

async function logSil(id) {
    if (!id) return;
    const onay = confirm('Bu log kaydını kalıcı olarak silmek istediğinize emin misiniz?');
    if (!onay) return;

    const token = localStorage.getItem('adminToken');
    if (!token) return;

    try {
        const response = await fetch(`http://127.0.0.1:5001/api/logs/${id}`, {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        const data = await response.json();

        if (response.ok && data.success) {
            fetchLogs();
        } else {
            alert('Silme işlemi başarısız: ' + (data.message || 'Bilinmeyen hata'));
        }
    } catch (error) {
        console.error('Log silme hatası:', error);
        alert('Sunucuyla iletişim kurulamadı.');
    }
}

function kanitGoruntusuAc(imgSrc) {
    let modal = document.getElementById('evidencePreviewModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'evidencePreviewModal';
        modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.82);backdrop-filter:blur(4px);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;';
        modal.innerHTML = `
            <div style="background:#0f0f11;border:1px solid #ef4444;border-radius:14px;padding:20px;max-width:420px;width:100%;text-align:center;">
                <h3 style="color:#ffffff;font-size:1rem;margin-bottom:12px;">Güvenlik İhlali Kanıt Görüntüsü</h3>
                <img id="evidencePreviewImg" src="" alt="Kanıt Görüntüsü" style="width:100%;border-radius:8px;border:1px solid #27272a;margin-bottom:14px;" />
                <button type="button" id="closeEvidenceModalBtn" style="background:#ef4444;color:#fff;border:none;padding:8px 18px;border-radius:8px;font-weight:600;cursor:pointer;">Kapat</button>
            </div>
        `;
        document.body.appendChild(modal);
        modal.addEventListener('click', (e) => {
            if (e.target === modal || e.target.id === 'closeEvidenceModalBtn') {
                modal.style.display = 'none';
            }
        });
    }
    const imgEl = document.getElementById('evidencePreviewImg');
    if (imgEl) imgEl.src = imgSrc;
    modal.style.display = 'flex';
}

function renderLogs(logs) {
    const tableBody = document.getElementById('log-table-body');
    tableBody.innerHTML = '';

    if (logs.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: #9ca3af;">Henüz sistemde hiç kayıtlı log bulunmuyor.</td></tr>';
        return;
    }

    logs.forEach(log => {
        let badgeClass = 'badge-success';
        if (log.status === 'warning') badgeClass = 'badge-warning';
        if (log.status === 'danger') badgeClass = 'badge-danger';

        const dateObj = new Date(log.createdAt);
        const dateStr = dateObj.toLocaleDateString('tr-TR', { day: '2-digit', month: 'long', year: 'numeric' });
        const timeStr = dateObj.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${dateStr}, ${timeStr}</td>
            <td>${log.userName || 'Bilinmiyor'}</td>
            <td>${log.eventType}</td>
            <td><span class="badge ${badgeClass}">${log.statusText}</span></td>
            <td>${log.evidenceImage ? '<a href="#" class="view-image-link">Görüntüyü İncele</a>' : '-'}</td>
            <td>
                <button type="button" class="action-btn text-danger" data-action="delete-log" data-id="${log._id}">Sil</button>
            </td>
        `;

        if (log.evidenceImage) {
            const link = tr.querySelector('.view-image-link');
            if (link) {
                link.addEventListener('click', (e) => {
                    e.preventDefault();
                    kanitGoruntusuAc(log.evidenceImage);
                });
            }
        }

        tableBody.appendChild(tr);
    });
}

function updateStats(logs) {
    let successCount = 0;
    let warningCount = 0;
    let dangerCount = 0;

    const today = new Date().setHours(0, 0, 0, 0);

    logs.forEach(log => {
        const logDate = new Date(log.createdAt).setHours(0, 0, 0, 0);

        if (logDate === today) {
            if (log.status === 'success') successCount++;
            if (log.status === 'warning') warningCount++;
            if (log.status === 'danger') dangerCount++;
        }
    });

    document.getElementById('stat-success').textContent = successCount;
    document.getElementById('stat-warning').textContent = warningCount;
    document.getElementById('stat-danger').textContent = dangerCount;
}