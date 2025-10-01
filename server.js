// استدعاء المكتبات المطلوبة
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');

const app = express();
const server = http.createServer(app);
// تمكين Socket.IO
const io = socketIo(server); 

// === تخزين مؤقت في الذاكرة لبيانات المستخدمين والرسائل ===
const connectedUsers = {}; 
const messageHistory = []; 
const ROLES = { ADMIN: 'Admin', MODERATOR: 'Moderator', USER: 'User' };
const ADMIN_PASSWORD = 'admin_secret_key'; // كلمة السر للأدمن

// تخديم الملفات الثابتة (للوصول إلى ملف index.html داخل مجلد public)
app.use(express.static('public'));

// دالة لمسح الرسائل (خاصة بالأدمن)
function clearChatHistory() {
    messageHistory.length = 0; 
    io.emit('system message', { text: 'تم مسح سجل الدردشة بواسطة الأدمن.', color: 'red' });
    io.emit('clear chat');
}

// === منطق اتصال ودردشة Socket.IO ===
io.on('connection', (socket) => {

    // 1. استقبال بيانات المستخدم (بما في ذلك محاولة الدخول كأدمن)
    socket.on('user join', ({ username, password }) => {
        let role = ROLES.USER;

        // التحقق من محاولة الدخول كأدمن
        if (password === ADMIN_PASSWORD) {
            role = ROLES.ADMIN;
            socket.emit('system message', { text: 'تم تسجيل دخولك كأدمن.', color: 'green' });
        }

        const user = {
            username: username,
            role: role,
            points: 0, 
            socketId: socket.id
        };

        connectedUsers[socket.id] = user;

        // إرسال البيانات الشخصية للمستخدم الجديد
        socket.emit('personal data', user); 

        // إرسال سجل الرسائل
        socket.emit('history', messageHistory);

        // إشعار انضمام
        const joinMessage = { user: 'System', text: `${user.username} (${user.role}) انضم للدردشة.`, role: 'System' };
        io.emit('chat message', joinMessage);

        // تحديث قائمة المستخدمين
        io.emit('users update', Object.values(connectedUsers));
    });

    // 2. الاستماع لرسالة الدردشة
    socket.on('chat message', (text) => {
        const sender = connectedUsers[socket.id];
        if (!sender) return;

        // زيادة نقاط المستخدم (نقطة واحدة لكل رسالة)
        sender.points += 1;

        const msg = { 
            user: sender.username, 
            text: text, 
            timestamp: new Date().toLocaleTimeString('ar-EG'),
            role: sender.role,
            points: sender.points
        };

        // حفظ الرسالة في السجل
        messageHistory.push(msg);
        if (messageHistory.length > 100) messageHistory.shift();

        // إرسال الرسالة للجميع وتحديث المستخدمين
        io.emit('chat message', msg);
        io.emit('users update', Object.values(connectedUsers));
    });

    // 3. أوامر الأدمن (مثل مسح الشات)
    socket.on('admin command', (command) => {
        const sender = connectedUsers[socket.id];
        if (sender && sender.role === ROLES.ADMIN) {
            if (command === 'clear') {
                clearChatHistory();
            } else {
                 socket.emit('system message', { text: `الأمر غير معروف: ${command}. الأمر المتاح هو /clear`, color: 'red' });
            }
        }
    });

    // 4. عند انقطاع الاتصال
    socket.on('disconnect', () => {
        const userLeaving = connectedUsers[socket.id];
        if (userLeaving) {
            delete connectedUsers[socket.id];

            // إشعار مغادرة
            const leaveMessage = { user: 'System', text: `${userLeaving.username} غادر الدردشة.`, role: 'System' };
            io.emit('chat message', leaveMessage);

            // تحديث قائمة المستخدمين
            io.emit('users update', Object.values(connectedUsers));
        }
    });
});

// بدء تشغيل الخادم
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port: ${PORT}`);
});
