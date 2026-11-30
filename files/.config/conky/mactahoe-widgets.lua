require 'cairo'
require 'cairo_xlib'

local WEATHER_STATE = os.getenv('HOME') .. '/.cache/mactahoe-widgets/weather.state'
local LUNAR_STATE = os.getenv('HOME') .. '/.cache/mactahoe-widgets/lunar.state'
local THERMAL = '/sys/class/thermal/thermal_zone0/temp'

local C = {
    white = { 1.00, 1.00, 1.00, 1.00 },
    sub = { 1.00, 1.00, 1.00, 0.75 },
}

local function clamp(value, low, high)
    if value < low then return low end
    if value > high then return high end
    return value
end

local function rounded_path(cr, x, y, w, h, r)
    r = math.min(r, w / 2, h / 2)
    cairo_new_sub_path(cr)
    cairo_arc(cr, x + w - r, y + r, r, -math.pi / 2, 0)
    cairo_arc(cr, x + w - r, y + h - r, r, 0, math.pi / 2)
    cairo_arc(cr, x + r, y + h - r, r, math.pi / 2, math.pi)
    cairo_arc(cr, x + r, y + r, r, math.pi, 3 * math.pi / 2)
    cairo_close_path(cr)
end

local function card(cr, x, y, w, h, r)
    cairo_set_source_rgba(cr, 0.0, 0.0, 0.0, 0.55)
    rounded_path(cr, x, y, w, h, r)
    cairo_fill(cr)

    cairo_set_line_width(cr, 1.0)
    cairo_set_source_rgba(cr, 1.0, 1.0, 1.0, 0.15)
    rounded_path(cr, x + 0.5, y + 0.5, w - 1.0, h - 1.0, r - 0.5)
    cairo_stroke(cr)
end

local function text_width(value, size, bold)
    local units = 0
    for char in value:gmatch('[%z\1-\127\194-\244][\128-\191]*') do
        if char == ' ' or char == '.' or char == ',' or char == ':' or char == '•' then
            units = units + 0.30
        else
            units = units + 0.56
        end
    end
    return units * size * (bold and 1.03 or 1.0)
end

local function text(cr, x, y, value, size, color, bold, align, family)
    if value == nil or value == '' then return end
    cairo_select_font_face(cr, family or 'Inter', CAIRO_FONT_SLANT_NORMAL,
        bold and CAIRO_FONT_WEIGHT_BOLD or CAIRO_FONT_WEIGHT_NORMAL)
    cairo_set_font_size(cr, size)

    if align == 'right' then
        x = x - text_width(value, size, bold)
    elseif align == 'center' then
        x = x - text_width(value, size, bold) / 2
    end

    cairo_set_source_rgba(cr, color[1], color[2], color[3], color[4] or 1)
    cairo_move_to(cr, x, y)
    cairo_show_text(cr, value)
end

local function image(cr, path, x, y, size)
    if path == nil or path == '' then return end
    local surface = cairo_image_surface_create_from_png(path)
    if cairo_surface_status(surface) ~= CAIRO_STATUS_SUCCESS then
        cairo_surface_destroy(surface)
        return
    end
    local width = cairo_image_surface_get_width(surface)
    local height = cairo_image_surface_get_height(surface)
    cairo_save(cr)
    cairo_translate(cr, x, y)
    cairo_scale(cr, size / width, size / height)

    cairo_set_source_rgba(cr, 0, 0, 0, 0.4)
    cairo_mask_surface(cr, surface, 3, 3)

    cairo_set_source_surface(cr, surface, 0, 0)
    cairo_paint(cr)
    cairo_restore(cr)
    cairo_surface_destroy(surface)
end

local function bar(cr, x, y, w, h, percent)
    percent = clamp(tonumber(percent) or 0, 0, 100)
    cairo_set_source_rgba(cr, 0, 0, 0, 0.2)
    rounded_path(cr, x, y, w, h, h / 2)
    cairo_fill(cr)
    if percent <= 0 then return end
    local fill_width = math.max(h, w * percent / 100)
    cairo_set_source_rgba(cr, 1, 1, 1, 0.95)
    rounded_path(cr, x, y, fill_width, h, h / 2)
    cairo_fill(cr)
end

local function clean(value)
    if value == nil then return '' end
    return (value:gsub('%s+', ' '):gsub('^%s+', ''):gsub('%s+$', ''))
end

local function conky_value(variable)
    return clean(conky_parse(variable))
end

local function number(value)
    return tonumber(value) or 0
end

local GPU_NAME_OVERRIDE = nil

local function read_file(path)
    local file = io.open(path, 'r')
    if not file then return nil end
    local line = file:read('*l')
    file:close()
    return line
end

local function read_number(path)
    return tonumber(read_file(path))
end

local function list_dir(path)
    local items = {}
    local handle = io.popen('ls -1 "' .. path .. '" 2>/dev/null')
    if handle then
        for line in handle:lines() do items[#items + 1] = line end
        handle:close()
    end
    return items
end

local CPU_HWMON = { k10temp = true, zenpower = true, k8temp = true, coretemp = true }
local CPU_TEMP_LABEL_RANK = { Tdie = 1, ['Package id 0'] = 1, Tctl = 2 }
local cpu_temp_path = nil

local function find_cpu_temp_path()
    for _, hw in ipairs(list_dir('/sys/class/hwmon')) do
        local dir = '/sys/class/hwmon/' .. hw
        if CPU_HWMON[read_file(dir .. '/name') or ''] then
            local best, best_rank = dir .. '/temp1_input', 50
            for i = 1, 8 do
                local rank = CPU_TEMP_LABEL_RANK[read_file(dir .. '/temp' .. i .. '_label') or '']
                if rank and rank < best_rank then
                    best, best_rank = dir .. '/temp' .. i .. '_input', rank
                end
            end
            return best
        end
    end
    return nil
end

local function cpu_temperature()
    if cpu_temp_path == nil then
        cpu_temp_path = find_cpu_temp_path() or false
    end
    local value = read_number(cpu_temp_path or THERMAL)
    if not value and cpu_temp_path then value = read_number(THERMAL) end
    return value and math.floor(value / 1000 + 0.5) or nil
end

local function clean_cpu_name(name)
    name = name:gsub('%(R%)', ''):gsub('%(TM%)', '')
        :gsub(' CPU .*', '')
        :gsub(' %d+%-Core Processor.*', '')
        :gsub(' [wW]/ Radeon.*', '')
        :gsub(' with Radeon.*', '')
        :gsub(' Processor$', '')
        :gsub('%s+', ' ')
    return (name:match('^%s*(.-)%s*$'))
end

local sys_cpu_name = nil
local function get_cpu_name()
    if sys_cpu_name then return sys_cpu_name end
    local file = io.open('/proc/cpuinfo', 'r')
    if file then
        for line in file:lines() do
            local name = line:match('model name%s+:%s+(.*)')
            if name then
                sys_cpu_name = clean_cpu_name(name)
                break
            end
        end
        file:close()
    end
    return sys_cpu_name or 'Unknown CPU'
end

local function parse_amd_gpu_name(line)
    local tail = line and line:match('%[AMD/ATI%]%s*(.*)$')
    if not tail then return 'Radeon Graphics' end
    tail = tail:gsub('%s*%(rev %x+%)%s*$', '')
    local model = tail:match('%[(.-)%]')
    if model and model:find('Radeon', 1, true) then
        model = model:match('^([^/]+)') or model
        return (model:gsub('^%s+', ''):gsub('%s+$', ''))
    end
    local codename = tail:match('^([^%[]-)%s*$')
    if codename and codename ~= '' then return 'Radeon Graphics (' .. codename .. ')' end
    return 'Radeon Graphics'
end

local function amd_gpu_name(device)
    local product = read_file(device .. '/product_name')
    if product and product ~= '' then return product end
    local slot = nil
    local uevent = io.open(device .. '/uevent', 'r')
    if uevent then
        for line in uevent:lines() do
            local value = line:match('^PCI_SLOT_NAME=([%x:%.]+)$')
            if value then
                slot = value
                break
            end
        end
        uevent:close()
    end
    if not slot then return 'Radeon Graphics' end
    local handle = io.popen('lspci -s ' .. slot .. ' 2>/dev/null')
    local line = handle and handle:read('*l')
    if handle then handle:close() end
    return parse_amd_gpu_name(line)
end

local gpu_info = nil

local function detect_gpu()
    local handle = io.popen('nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null')
    if handle then
        local name = handle:read('*l')
        handle:close()
        if name and name ~= '' then
            return { vendor = 'nvidia', name = (name:gsub('NVIDIA GeForce ', '')) }
        end
    end

    local best = nil
    for _, entry in ipairs(list_dir('/sys/class/drm')) do
        if entry:match('^card%d+$') then
            local device = '/sys/class/drm/' .. entry .. '/device'
            if read_file(device .. '/vendor') == '0x1002' and read_number(device .. '/gpu_busy_percent') then
                local vram = read_number(device .. '/mem_info_vram_total') or 0
                if not best or vram > best.vram_total then
                    local temp_path = nil
                    local hw = list_dir(device .. '/hwmon')[1]
                    if hw then temp_path = device .. '/hwmon/' .. hw .. '/temp1_input' end
                    best = { vendor = 'amd', device = device, vram_total = vram, temp_path = temp_path }
                end
            end
        end
    end
    if best then best.name = amd_gpu_name(best.device) end
    return best
end

local function get_gpu()
    if gpu_info == nil then gpu_info = detect_gpu() or false end
    return gpu_info or nil
end

local function gpu_values()
    local gpu = get_gpu()
    if not gpu then return {} end

    if gpu.vendor == 'nvidia' then
        local raw = conky_value(
            '${execi 5 nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits}')
        local util, used, total, temp = raw:match('(%d+)%s*,%s*(%d+)%s*,%s*(%d+)%s*,%s*(%d+)')
        return { util = tonumber(util), used = tonumber(used), total = tonumber(total), temp = tonumber(temp) }
    end

    local used = read_number(gpu.device .. '/mem_info_vram_used')
    local temp = gpu.temp_path and read_number(gpu.temp_path)
    local has_vram = used and gpu.vram_total > 0
    return {
        util = read_number(gpu.device .. '/gpu_busy_percent'),
        used = has_vram and math.floor(used / 1048576) or nil,
        total = has_vram and math.floor(gpu.vram_total / 1048576) or nil,
        temp = temp and math.floor(temp / 1000 + 0.5) or nil,
    }
end

local function get_gpu_name()
    if GPU_NAME_OVERRIDE then return GPU_NAME_OVERRIDE end
    local gpu = get_gpu()
    return gpu and gpu.name or 'Unknown GPU'
end

local function speed_text(value)
    local speed = tonumber(value) or 0
    if speed >= 1024 then return string.format('%.1f MB/s', speed / 1024) end
    return string.format('%.0f KB/s', speed)
end

local function read_state(path)
    local state = {}
    local file = io.open(path or WEATHER_STATE, 'r')
    if not file then return state end
    for line in file:lines() do
        local key, value = line:match('^([^=]+)=(.*)$')
        if key then state[key] = value end
    end
    file:close()
    return state
end

local function draw_weather(cr, width, height)
    card(cr, 10, 8, width - 20, height - 18, 26)
    local state = read_state()
    text(cr, 32, 41, state.city or 'Hà Nội', 16, C.white, true, 'left', 'Inter')
    text(cr, 32, 60, state.date or '', 13.0, C.sub, false, 'left')
    text(cr, 32, 119, (state.temp or '--') .. '°', 54, C.white, true, 'left', 'Inter')
    text(cr, 32, 142, state.condition or 'Đang tải…', 15.0, C.sub, true)
    text(cr, 32, 164, 'H:' .. (state.high or '--') .. '°    L:' .. (state.low or '--') .. '°', 14.0, C.sub, false)
    text(cr, 32, 184,
        'Cảm giác ' ..
        (state.feels or '--') ..
        '°   •   Độ ẩm ' .. (state.humidity or '--') .. '%   •   Gió ' .. (state.wind or '--') .. ' km/h', 12.0, C.sub,
        false)
    image(cr, state.icon, width - 132, 24, 96)
end

local function draw_system(cr, width, height)
    card(cr, 10, 8, width - 20, height - 18, 26)
    text(cr, 32, 41, 'Hệ thống', 16, C.white, true, 'left', 'Inter')
    text(cr, width - 32, 41, conky_value('${uptime}'), 12.0, C.sub, true, 'right')

    local cpu = number(conky_value('${cpu}'))
    local cpu_temp = cpu_temperature()
    local cpu_sub = get_cpu_name() .. (cpu_temp and ('  •  ' .. cpu_temp .. '°C') or '')
    text(cr, 32, 69, 'CPU', 14.0, C.sub, true)
    text(cr, width - 32, 69, string.format('%.0f%%', cpu), 14.0, C.white, true, 'right')
    bar(cr, 32, 78, width - 64, 6, cpu)
    text(cr, 32, 96, cpu_sub, 12.0, C.sub, false)

    local gpu = gpu_values()
    local gpu_util = gpu.util or 0
    local gpu_value = string.format('%.0f%%', gpu_util) .. (gpu.temp and ('  •  ' .. gpu.temp .. '°C') or '')
    local gpu_sub = get_gpu_name() .. (gpu.used and string.format('  •  %d/%d MB', gpu.used, gpu.total) or '')
    text(cr, 32, 114, 'GPU', 14.0, C.sub, true)
    text(cr, width - 32, 114, gpu_value, 14.0, C.white, true, 'right')
    bar(cr, 32, 123, width - 64, 6, gpu_util)
    text(cr, 32, 141, gpu_sub, 12.0, C.sub, false)

    local mem_percent = number(conky_value('${memperc}'))
    text(cr, 32, 159, 'RAM', 14.0, C.sub, true)
    text(cr, width - 32, 159, string.format('%.0f%%', mem_percent), 14.0, C.white, true, 'right')
    bar(cr, 32, 168, width - 64, 6, mem_percent)
    text(cr, 32, 186,
        clean(conky_value('${mem}')) ..
        ' / ' ..
        clean(conky_value('${memmax}')) .. '  •  Swap ' .. string.format('%.0f%%', number(conky_value('${swapperc}'))),
        12.0, C.sub, false)

    local disk_percent = number(conky_value('${fs_used_perc /}'))
    text(cr, 32, 204, 'SSD', 14.0, C.sub, true)
    text(cr, width - 32, 204, string.format('%.0f%%', disk_percent), 14.0, C.white, true, 'right')
    bar(cr, 32, 213, width - 64, 6, disk_percent)
    text(cr, 32, 231, clean(conky_value('${fs_used /}')) .. ' / ' .. clean(conky_value('${fs_size /}')), 12.0, C.sub,
        false)

    cairo_set_source_rgba(cr, 1, 1, 1, 0.2)
    cairo_set_line_width(cr, 1)
    cairo_move_to(cr, 32, 245); cairo_line_to(cr, width - 32, 245); cairo_stroke(cr)

    local ip = conky_value('${addr enp6s0}')
    text(cr, 32, 264, 'Mạng', 14.0, C.sub, true)
    text(cr, width - 32, 264,
        '↓ ' ..
        speed_text(conky_value('${downspeedf enp6s0}')) .. '    ↑ ' .. speed_text(conky_value('${upspeedf enp6s0}')),
        13.0, C.white, true, 'right')
    text(cr, 32, 281, 'enp6s0' .. (ip ~= '' and ('  •  ' .. ip) or ''), 12.0, C.sub, false)
end

local function draw_lunar(cr, width, height)
    card(cr, 10, 8, width - 20, height - 18, 24)
    local state = read_state(LUNAR_STATE)

    text(cr, 32, 37, 'Âm lịch', 16, C.white, true, 'left', 'Inter')
    text(cr, width - 32, 37, 'Hôm nay', 12.0, C.sub, true, 'right')
    text(cr, 32, 95, state.lunar_day or '--', 46, C.white, true, 'left', 'Inter')

    local lunar_month_label = 'Tháng ' .. (state.lunar_month or '--') .. (state.lunar_leap == '1' and ' nhuận' or '')
    text(cr, 104, 67, lunar_month_label .. ' · ' .. (state.lunar_year_name or ''), 15.0, C.white, true, 'left',
        'Inter')
    text(cr, 104, 88, 'Âm lịch hôm nay', 13.0, C.sub, true)

    cairo_set_source_rgba(cr, 1, 1, 1, 0.2)
    cairo_set_line_width(cr, 1)
    cairo_move_to(cr, 32, 105); cairo_line_to(cr, width - 32, 105); cairo_stroke(cr)

    text(cr, 32, 126, 'Dương lịch', 12.5, C.sub, true)
    text(cr, 104, 126,
        string.format('%02d/%02d/%s', tonumber(state.solar_day) or 0, tonumber(state.solar_month) or 0,
            state.solar_year or '----') .. '  ·  ' .. (state.weekday or ''), 13.0, C.sub, false)
end

local function read_uptime_seconds()
    local file = io.open('/proc/uptime', 'r')
    if not file then return 0 end
    local raw = file:read('*l')
    file:close()
    return tonumber(raw and raw:match('^(%d+%.?%d*)')) or 0
end

local function clock_text(seconds)
    seconds = math.max(0, math.floor(seconds))
    return string.format('%02d:%02d', math.floor(seconds / 60), seconds % 60)
end

local function draw_rest(cr, width, height)
    card(cr, 10, 8, width - 20, height - 18, 24)
    local uptime = read_uptime_seconds()
    local cycle = math.floor(uptime) % 3300
    local on_break = cycle >= 3000

    local days, hours, minutes = math.floor(uptime / 86400), math.floor(uptime / 3600) % 24, math.floor(uptime / 60) % 60
    local uptime_label = days > 0 and string.format('%d ngày %dh', days, hours) or
        (hours > 0 and string.format('%dh %02dm', hours, minutes) or string.format('%d phút', minutes))

    text(cr, 32, 37, 'Nhắc nghỉ', 16, C.white, true, 'left', 'Inter')
    text(cr, 32, 72, uptime_label, 27, C.white, true, 'left', 'Inter')
    text(cr, 32, 93, 'Máy hoạt động', 12.0, C.sub, true)

    local progress, status, hint
    if on_break then
        progress = (cycle - 3000) / 300 * 100
        status = 'Nghỉ ngắn · còn ' .. clock_text(3300 - cycle)
        hint = 'Đi lại nhẹ nhàng, rời màn hình.'
    else
        progress = cycle / 3000 * 100
        status = 'Còn ' .. clock_text(3000 - cycle) .. ' đến giờ nghỉ'
        hint = cycle >= 2700 and 'Sắp đến lúc đứng dậy, vươn vai.' or 'Đổi tư thế, chớp mắt và nhìn xa.'
    end

    bar(cr, 32, 108, width - 64, 7, progress)
    text(cr, 32, 132, status, 13.0, C.white, true)
    text(cr, 32, 151, hint, 12.0, C.sub, false)
end

local function read_clock_theme()
    local path = os.getenv('HOME') .. '/.cache/mactahoe-widgets/clock_theme.txt'
    local file = io.open(path, 'r')
    if not file then return 'cyan' end
    local theme = file:read('*l')
    file:close()
    return theme and theme:gsub('%s+', '') or 'cyan'
end

local THEMES = {
    cyan       = { glow = { 0.20, 0.80, 1.00 }, bot = { 0.60, 0.90, 1.00 }, bar = { 0.30, 0.85, 1.00 } },
    blue       = { glow = { 0.25, 0.50, 1.00 }, bot = { 0.60, 0.75, 1.00 }, bar = { 0.40, 0.60, 1.00 } },
    teal       = { glow = { 0.10, 0.85, 0.80 }, bot = { 0.55, 0.95, 0.90 }, bar = { 0.30, 0.90, 0.85 } },
    emerald    = { glow = { 0.10, 0.90, 0.50 }, bot = { 0.50, 1.00, 0.70 }, bar = { 0.25, 0.95, 0.60 } },
    lime       = { glow = { 0.55, 0.95, 0.20 }, bot = { 0.80, 1.00, 0.50 }, bar = { 0.65, 0.95, 0.35 } },
    gold       = { glow = { 1.00, 0.85, 0.20 }, bot = { 1.00, 0.95, 0.60 }, bar = { 1.00, 0.90, 0.40 } },
    orange     = { glow = { 1.00, 0.60, 0.10 }, bot = { 1.00, 0.80, 0.50 }, bar = { 1.00, 0.70, 0.30 } },
    sunset     = { glow = { 1.00, 0.40, 0.20 }, bot = { 1.00, 0.80, 0.40 }, bar = { 1.00, 0.55, 0.30 } },
    red        = { glow = { 1.00, 0.25, 0.25 }, bot = { 1.00, 0.60, 0.55 }, bar = { 1.00, 0.40, 0.40 } },
    rose       = { glow = { 1.00, 0.35, 0.60 }, bot = { 1.00, 0.70, 0.80 }, bar = { 1.00, 0.50, 0.70 } },
    purple     = { glow = { 0.80, 0.30, 1.00 }, bot = { 0.90, 0.60, 1.00 }, bar = { 0.85, 0.45, 1.00 } },
    lavender   = { glow = { 0.65, 0.60, 1.00 }, bot = { 0.85, 0.80, 1.00 }, bar = { 0.75, 0.70, 1.00 } },
    white      = { glow = { 1.00, 1.00, 1.00 }, bot = { 0.80, 0.80, 0.80 }, bar = { 1.00, 1.00, 1.00 } },

    magenta    = { glow = { 1.00, 0.00, 1.00 }, bot = { 1.00, 0.30, 1.00 }, bar = { 1.00, 0.40, 1.00 } },
    crimson    = { glow = { 0.86, 0.08, 0.24 }, bot = { 0.90, 0.20, 0.30 }, bar = { 0.85, 0.15, 0.25 } },
    coral      = { glow = { 1.00, 0.50, 0.31 }, bot = { 1.00, 0.60, 0.40 }, bar = { 1.00, 0.55, 0.35 } },
    peach      = { glow = { 1.00, 0.85, 0.73 }, bot = { 1.00, 0.90, 0.80 }, bar = { 1.00, 0.80, 0.70 } },
    amber      = { glow = { 1.00, 0.75, 0.00 }, bot = { 1.00, 0.85, 0.20 }, bar = { 1.00, 0.80, 0.10 } },
    lemon      = { glow = { 1.00, 0.97, 0.00 }, bot = { 1.00, 1.00, 0.40 }, bar = { 1.00, 0.95, 0.20 } },
    mint       = { glow = { 0.60, 1.00, 0.60 }, bot = { 0.70, 1.00, 0.70 }, bar = { 0.50, 0.95, 0.50 } },
    forest     = { glow = { 0.13, 0.55, 0.13 }, bot = { 0.20, 0.65, 0.20 }, bar = { 0.15, 0.60, 0.15 } },
    jade       = { glow = { 0.00, 0.66, 0.42 }, bot = { 0.10, 0.75, 0.50 }, bar = { 0.05, 0.70, 0.45 } },
    seafoam    = { glow = { 0.18, 0.85, 0.60 }, bot = { 0.30, 0.95, 0.70 }, bar = { 0.20, 0.90, 0.65 } },
    sky        = { glow = { 0.53, 0.81, 0.92 }, bot = { 0.60, 0.90, 1.00 }, bar = { 0.55, 0.85, 0.95 } },
    azure      = { glow = { 0.00, 0.50, 1.00 }, bot = { 0.20, 0.60, 1.00 }, bar = { 0.10, 0.55, 1.00 } },
    cobalt     = { glow = { 0.00, 0.28, 0.67 }, bot = { 0.10, 0.40, 0.80 }, bar = { 0.05, 0.35, 0.75 } },
    indigo     = { glow = { 0.29, 0.00, 0.51 }, bot = { 0.40, 0.10, 0.70 }, bar = { 0.35, 0.05, 0.60 } },
    violet     = { glow = { 0.54, 0.17, 0.89 }, bot = { 0.65, 0.30, 1.00 }, bar = { 0.60, 0.25, 0.95 } },
    plum       = { glow = { 0.87, 0.63, 0.87 }, bot = { 0.95, 0.75, 0.95 }, bar = { 0.90, 0.70, 0.90 } },
    fuchsia    = { glow = { 1.00, 0.00, 0.50 }, bot = { 1.00, 0.20, 0.60 }, bar = { 1.00, 0.10, 0.55 } },
    orchid     = { glow = { 0.85, 0.44, 0.84 }, bot = { 0.95, 0.55, 0.95 }, bar = { 0.90, 0.50, 0.90 } },
    ruby       = { glow = { 0.88, 0.07, 0.37 }, bot = { 0.95, 0.20, 0.45 }, bar = { 0.90, 0.15, 0.40 } },
    pink       = { glow = { 1.00, 0.75, 0.80 }, bot = { 1.00, 0.85, 0.90 }, bar = { 1.00, 0.80, 0.85 } },
    ice        = { glow = { 0.69, 0.88, 0.90 }, bot = { 0.80, 0.95, 1.00 }, bar = { 0.75, 0.90, 0.95 } },
    silver     = { glow = { 0.75, 0.75, 0.75 }, bot = { 0.85, 0.85, 0.85 }, bar = { 0.80, 0.80, 0.80 } },
    slate      = { glow = { 0.44, 0.50, 0.56 }, bot = { 0.55, 0.60, 0.65 }, bar = { 0.50, 0.55, 0.60 } },
    bronze     = { glow = { 0.80, 0.50, 0.20 }, bot = { 0.90, 0.60, 0.30 }, bar = { 0.85, 0.55, 0.25 } },
    chartreuse = { glow = { 0.50, 1.00, 0.00 }, bot = { 0.60, 1.00, 0.20 }, bar = { 0.55, 1.00, 0.10 } },
    matcha     = { glow = { 0.70, 0.86, 0.60 }, bot = { 0.80, 0.95, 0.70 }, bar = { 0.75, 0.90, 0.65 } },
}

local function theme_colors()
    return THEMES[read_clock_theme()] or THEMES.cyan
end

local function draw_clock(cr)
    local hours = os.date('%H')
    local minutes = os.date('%M')
    local size = 220
    local x = 8
    local hours_width = text_width(hours, size, false)
    local colon_width = size * 0.30
    local text_y = 238

    cairo_select_font_face(cr, 'Inter', CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_WEIGHT_BOLD)
    cairo_set_font_size(cr, size)

    cairo_set_source_rgba(cr, 0, 0, 0, 0.6)
    cairo_move_to(cr, x + 6, text_y + 8)
    cairo_show_text(cr, hours)
    cairo_move_to(cr, x + hours_width + colon_width + 6, text_y + 8)
    cairo_show_text(cr, minutes)

    local colors = theme_colors()
    local glow_r, glow_g, glow_b = colors.glow[1], colors.glow[2], colors.glow[3]
    local top_r, top_g, top_b = 1.0, 1.0, 1.0
    local bot_r, bot_g, bot_b = colors.bot[1], colors.bot[2], colors.bot[3]

    for i = 1, 6 do
        cairo_set_source_rgba(cr, glow_r, glow_g, glow_b, 0.04)
        cairo_move_to(cr, x + i, text_y + i)
        cairo_show_text(cr, hours)
        cairo_move_to(cr, x - i, text_y - i)
        cairo_show_text(cr, hours)

        cairo_move_to(cr, x + hours_width + colon_width + i, text_y + i)
        cairo_show_text(cr, minutes)
        cairo_move_to(cr, x + hours_width + colon_width - i, text_y - i)
        cairo_show_text(cr, minutes)
    end

    local pat = cairo_pattern_create_linear(x, text_y - size * 0.8, x, text_y)
    cairo_pattern_add_color_stop_rgba(pat, 0.0, top_r, top_g, top_b, 1.0)
    cairo_pattern_add_color_stop_rgba(pat, 1.0, bot_r, bot_g, bot_b, 0.9)
    cairo_set_source(cr, pat)

    cairo_move_to(cr, x, text_y)
    cairo_show_text(cr, hours)
    cairo_move_to(cr, x + hours_width + colon_width, text_y)
    cairo_show_text(cr, minutes)
    cairo_pattern_destroy(pat)

    local colon_x = x + hours_width + colon_width / 2
    local seconds = tonumber(os.date('%S')) or 0
    local colon_alpha = seconds % 2 == 0 and 0.95 or 0.30

    cairo_set_source_rgba(cr, glow_r, glow_g, glow_b, colon_alpha)
    cairo_arc(cr, colon_x, text_y - 90, 10, 0, 2 * math.pi); cairo_fill(cr)
    cairo_arc(cr, colon_x, text_y - 40, 10, 0, 2 * math.pi); cairo_fill(cr)
end

local function cava_file()
    local runtime = os.getenv('XDG_RUNTIME_DIR')
    local base = (runtime and runtime ~= '') and runtime or (os.getenv('HOME') .. '/.cache/mactahoe-widgets')
    return base .. '/mactahoe-cava.dat'
end

local function draw_cava(cr, width, height)
    local values = {}
    local file = io.open(cava_file(), 'r')
    if file then
        local line = file:read('*l')
        file:close()
        if line then
            for number in line:gmatch('%d+') do
                values[#values + 1] = clamp(tonumber(number) / 100, 0, 1)
            end
        end
    end
    local count = #values
    if count == 0 then return end

    local color = theme_colors().bar
    local gap = 5
    local bar_w = (width - gap * (count - 1)) / count

    local halo_x = 1.8
    local halo_y = 3
    local base = height - halo_y
    local max_h = height - 2 * halo_y

    local heights = {}
    for i = 1, count do
        heights[i] = math.max(3, values[i] * max_h)
    end

    for i = 1, count do
        local h = heights[i]
        local x = (i - 1) * (bar_w + gap)
        local w = bar_w + 2 * halo_x
        cairo_set_source_rgba(cr, 1, 1, 1, 0.55 + 0.4 * values[i])
        rounded_path(cr, x - halo_x, base - h - halo_y, w, h + 2 * halo_y, w / 2)
        cairo_fill(cr)
    end

    for i = 1, count do
        local h = heights[i]
        local x = (i - 1) * (bar_w + gap)
        local alpha = 0.75 + 0.25 * values[i]
        cairo_set_source_rgba(cr, color[1], color[2], color[3], alpha)
        rounded_path(cr, x, base - h, bar_w, h, bar_w / 2)
        cairo_fill(cr)
    end
end

local function begin_draw()
    if conky_window == nil then return nil, nil end
    local surface = cairo_xlib_surface_create(
        conky_window.display,
        conky_window.drawable,
        conky_window.visual,
        conky_window.width,
        conky_window.height
    )
    local cr = cairo_create(surface)
    cairo_set_operator(cr, CAIRO_OPERATOR_SOURCE)
    cairo_set_source_rgba(cr, 0, 0, 0, 0)
    cairo_paint(cr)
    cairo_set_operator(cr, CAIRO_OPERATOR_OVER)
    return cr, surface
end

local function end_draw(cr, surface)
    if cr then cairo_destroy(cr) end
    if surface then cairo_surface_destroy(surface) end
end

function conky_weather()
    local cr, surface = begin_draw()
    if cr == nil then return end
    draw_weather(cr, conky_window.width, conky_window.height)
    end_draw(cr, surface)
end

function conky_system()
    local cr, surface = begin_draw()
    if cr == nil then return end
    draw_system(cr, conky_window.width, conky_window.height)
    end_draw(cr, surface)
end

function conky_lunar()
    local cr, surface = begin_draw()
    if cr == nil then return end
    draw_lunar(cr, conky_window.width, conky_window.height)
    end_draw(cr, surface)
end

function conky_rest()
    local cr, surface = begin_draw()
    if cr == nil then return end
    draw_rest(cr, conky_window.width, conky_window.height)
    end_draw(cr, surface)
end

function conky_cava()
    local cr, surface = begin_draw()
    if cr == nil then return end
    draw_cava(cr, conky_window.width, conky_window.height)
    end_draw(cr, surface)
end

function conky_clock()
    local cr, surface = begin_draw()
    if cr == nil then return end
    draw_clock(cr)
    end_draw(cr, surface)
end
