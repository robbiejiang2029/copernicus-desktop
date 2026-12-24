const fs = require('fs');
const assert = require('assert');
const plan = fs.readFileSync('src-tauri/src/task_plan.rs', 'utf8');
const daemon = fs.readFileSync('src-tauri/src/daemon.rs', 'utf8');

// 第四轮 P1-A：相对文件名漏过只认绝对路径的旧核对，模型诚实说无法确认仍落 done。
// 核实门改看目标本身：要求真实副作用且无执行工具，一律未核实，不得 done。
assert(plan.includes('unverified_side_effect_goal'));
assert(plan.includes('extract_named_files'));
assert(plan.includes('relative_named_file_goal_is_unverified_regardless_of_wording'));
assert(plan.includes('copernicus-r4-test.txt'));
// 纯文字产出/问建议不误伤的用例必须在 Rust 测试里。
assert(plan.includes('给我删除旧文件的建议'));
assert(plan.includes('帮我写一封邮件草稿'));
// 调用方仍以核实结果决定 final_status，未核实落 failed。
assert(daemon.includes('unverified_side_effect_claim(&input, &outputs)'));
assert(daemon.includes('"failed"'));

console.log('p1a verification gate ok');
