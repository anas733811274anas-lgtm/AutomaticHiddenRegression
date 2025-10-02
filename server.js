// ====== الإعدادات الأساسية والمكتبات ======
const express = require('express');
const app = express();
const http = require('http').Server(app);
const io = require('socket.io')(http);
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const passport = require('passport');
const LocalStrategy = require('passport-local').Strategy;

const PORT = process.env.PORT || 3000; // تم التعديل هنا: استخدام منفذ Replit أو 3000 كافتراضي

// === متغيرات الأمان ===
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin_secret_key'; 
const MONGO_URI = process.env.MONGO_URI; 

if (!MONGO_URI) {
    console.error("FATAL ERROR: MONGO_URI is not defined in Secrets.");
    process.exit(1);
}

// ====== 1. قاعدة البيانات (MongoDB) ======
mongoose.connect(MONGO_URI)
    .then(() => console.log('MongoDB Connected Successfully for Hiwar.'))
    .catch(err => console.error('MongoDB Connection Error:', err));

// تعريف نموذج المستخدم (User Schema)
const UserSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    password: { type: String, default: null }, 
    role: { type: String, default: 'User' },
    points: { type: Number, default: 0 },
    isGuest: { type: Boolean, default: false }
});

const User = mongoose.model('User', UserSchema);

// ====== 2. الإعدادات الوسطية (Middleware) و Passport ======

// إعداد الجلسات (Sessions) لتذكر المستخدمين
app.use(session({
    secret: 'secret_hiwar_key_123', 
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({ mongoUrl: MONGO_URI }),
    cookie: { maxAge: 1000 * 60 * 60 * 24 } 
}));

// تهيئة Passport
app.use(passport.initialize());
app.use(passport.session());
app.use(express.static('public'));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// استراتيجية المصادقة المحلية
passport.use(new LocalStrategy(
    async (username, password, done) => {
        try {
            const user = await User.findOne({ username: username });
            if (!user) return done(null, false, { message: 'اسم المستخدم غير موجود.' });
            if (!user.password || user.isGuest) return done(null, false, { message: 'هذا الحساب ضيف أو لا يملك كلمة مرور.' });

            const isMatch = await bcrypt.compare(password, user.password);
            if (isMatch) return done(null, user);

            return done(null, false, { message: 'كلمة المرور غير صحيحة.' });
        } catch (err) {
            return done(err);
        }
    }
));

// حفظ واسترجاع بيانات المستخدم في الجلسة
passport.serializeUser((user, done) => { done(null, user.id); });
passport.deserializeUser(async (id, done) => {
    try {
        const user = await User.findById(id);
        done(null, user);
    } catch (err) {
        done(err);
    }
});


// ====== 3. مسارات المصادقة (Auth Routes) ======

// توجيه الصفحة الرئيسية لملف الدخول
app.get('/', (req, res) => { res.sendFile(__dirname + '/public/index.html'); });

// تسجيل دخول المستخدمين المسجلين أو الأدمن
app.post('/login', passport.authenticate('local', {
    failureRedirect: '/fail'
}), (req, res) => { res.redirect('/chat'); });

// تسجيل مستخدم جديد بالبريد وكلمة السر
app.post('/register', async (req, res, next) => {
    const { username, password } = req.body;
    try {
        let user = await User.findOne({ username });
        if (user) return res.send('اسم المستخدم موجود بالفعل! <a href="/">العودة</a>');

        const hashedPassword = await bcrypt.hash(password, 10);
        user = new User({ username, password: hashedPassword, role: 'User', points: 0, isGuest: false });
        await user.save();

        req.login(user, (err) => { // تسجيل الدخول مباشرة بعد التسجيل
            if (err) return next(err);
            res.redirect('/chat');
        });
    } catch (err) {
        res.send('حدث خطأ أثناء التسجيل: ' + err.message);
    }
});

// مسار التسجيل كضيف
app.post('/login/guest', async (req, res, next) => {
    const guestUsername = 'ضيف_' + Math.floor(Math.random() * 100000);
    try {
        const user = new User({ username: guestUsername, role: 'User', isGuest: true, points: 0 });
        await user.save();

        req.login(user, (err) => { // تسجيل دخول الضيف مباشرةً
            if (err) return next(err);
            res.redirect('/chat');
        });
    } catch (err) {
        res.redirect('/fail');
    }
});

// مسار الخروج
app.get('/logout', (req, res, next) => {
    req.logout((err) => { 
        if (err) return next(err);
        res.redirect('/');
    });
});

// مسار فشل الدخول
app.get('/fail', (req, res) => { res.send('فشل تسجيل الدخول. <a href="/">العودة للصفحة الرئيسية</a>'); });

// مسار صفحة الدردشة (محمي)
app.get('/chat', (req, res) => {
    if (req.isAuthenticated()) { // تحقق من أن المستخدم سجل دخوله
        res.sendFile(__dirname + '/public/chat.html');
    } else {
        res.redirect('/');
    }
});

// ====== 4. Socket.IO (الدردشة الفورية) ======
const activeUsers = new Map(); 

io.use((socket, next) => {
    session({
        secret: 'secret_hiwar_key_123', 
        resave: false,
        saveUninitialized: false,
        store: MongoStore.create({ mongoUrl: MONGO_URI })
    })(socket.request, {}, next);
}).use((socket, next) => {
    passport.initialize()(socket.request, {}, next);
}).use((socket, next) => {
    passport.session()(socket.request, {}, next);
}).use((socket, next) => {
    if (socket.request.user) { next(); } else { next(new Error('Unauthenticated')); }
});

io.on('connection', async (socket) => {
    const user = socket.request.user;

    // إضافة المستخدم النشط
    if (!activeUsers.has(user._id.toString())) {
        activeUsers.set(user._id.toString(), { 
            id: socket.id, username: user.username, role: user.role, points: user.points, isGuest: user.isGuest
        });
        io.emit('users update', Array.from(activeUsers.values()));
        io.emit('chat message', {
            user: 'System', role: 'System', text: `${user.username} انضم إلى الحوار.`, timestamp: new Date().toLocaleTimeString('ar-EG')
        });
    }

    // إرسال البيانات الشخصية
    socket.emit('personal data', { username: user.username, role: user.role, points: user.points });

    // معالجة الرسائل
    socket.on('chat message', async (msg) => {
        io.emit('chat message', {
            user: user.username, role: user.role, points: user.points, text: msg, timestamp: new Date().toLocaleTimeString('ar-EG')
        });
    });

    // معالجة الأوامر الإدارية (مثل مسح الشات)
    socket.on('admin command', async (command) => {
        if (user.role === 'Admin' && command === 'clear') {
            io.emit('clear chat');
            io.emit('chat message', { user: 'System', role: 'System', text: 'قام الأدمن بمسح سجل الرسائل.', timestamp: new Date().toLocaleTimeString('ar-EG') });
        } else if (user.role !== 'Admin') {
            socket.emit('system message', { text: 'لا تمتلك صلاحيات الأدمن.' });
        }
    });

    // معالجة الانقطاع
    socket.on('disconnect', () => {
        const userId = user._id.toString();
        const disconnectingUser = activeUsers.get(userId);

        if (disconnectingUser) {
            activeUsers.delete(userId);
            io.emit('users update', Array.from(activeUsers.values()));
            io.emit('chat message', {
                user: 'System', role: 'System', text: `${disconnectingUser.username} غادر الحوار.`, timestamp: new Date().toLocaleTimeString('ar-EG')
            });

            // حذف المستخدم الضيف من قاعدة البيانات عند مغادرته (للتنظيف)
            if (disconnectingUser.isGuest) {
                 User.deleteOne({ _id: user._id }).exec();
            }
        }
    });
});

// ====== 5. تشغيل الخادم ======
http.listen(PORT, () => {
    console.log(`Hiwar Chat server listening on port ${PORT}`);

    // إنشاء مستخدم الأدمن الافتراضي عند أول تشغيل
    User.findOne({ role: 'Admin' }).then(async (admin) => {
        if (!admin) {
            const hashedPassword = await bcrypt.hash(ADMIN_PASSWORD, 10);
            const adminUser = new User({
                username: 'Admin',
                password: hashedPassword,
                role: 'Admin',
                points: 999
            });
            await adminUser.save();
            console.log('Default Admin user created. Login: Admin / admin_secret_key');
        }
    });
});
