"""
生成 Office 测试样例（内容完全虚构）。需要 python-docx、openpyxl 和 LibreOffice：

    python3 tests/fixtures/make_fixtures.py

产物：report.docx / report.doc、report.xlsx / report.xls / report.ods、report-gbk.csv
期望结果见 tests/office.test.ts。
"""
import datetime
import os
import subprocess
import tempfile

from docx import Document
from openpyxl import Workbook

HERE = os.path.dirname(os.path.abspath(__file__))
ITEMS = ['货币资金', '应收账款', '存货', '固定资产', '短期借款', '应付账款', '营业收入', '营业成本']


def amount(i, k):
    # 跨越多个数量级、确定性的金额
    return round(((i * 7919 + k * 104729) % 9973 + 17) * 10 ** (i % 6) / 7.3, 2)


def make_docx(path):
    doc = Document()
    doc.add_heading('测试公司 2024 年年度报告', level=1)
    doc.add_paragraph('截至2024年12月31日，公司营业收入为 1,234,567.89 元，详见附注 15。')
    doc.add_paragraph('毛利率为 35.6%，较上年提高 2.1 个百分点。')
    table = doc.add_table(rows=1, cols=4)
    table.rows[0].cells[0].text = '项目'
    table.rows[0].cells[1].text = '附注'
    table.rows[0].cells[2].text = '期末余额'
    table.rows[0].cells[3].text = '上年年末余额'
    for i in range(1, 21):
        cells = table.add_row().cells
        cells[0].text = ITEMS[i % 8]
        cells[1].text = f'七、{i}'
        cells[2].text = f'{amount(i, 1):,.2f}'
        cells[3].text = f'{amount(i, 2):,.2f}'
    doc.add_paragraph('报告期末现金余额 98,765.43 元。')
    doc.save(path)


def make_xlsx(path):
    wb = Workbook()
    ws = wb.active
    ws.title = '资产负债表'
    ws.append(['序号', '项目', '期末余额', '上年年末余额', '增长率', '报告日期'])
    for i in range(1, 21):
        ws.append([i, ITEMS[i % 8], amount(i, 1), amount(i, 2), (i % 9) / 37, datetime.date(2024, 12, 31)])
        r = ws.max_row
        ws.cell(r, 3).number_format = '#,##0.00'
        ws.cell(r, 4).number_format = '#,##0.00'
        ws.cell(r, 5).number_format = '0.00%'
        ws.cell(r, 6).number_format = 'yyyy-mm-dd'
    ws2 = wb.create_sheet('利润表')
    ws2.append(['项目', '本期金额', '说明'])
    ws2.append(['营业收入', 98765432.1, '附注 15'])
    ws2.append(['营业成本', 54321098.7, ''])
    ws2.append(['研发费用', 1234567.8, ''])
    ws2.append(['投资收益', 345678.9, ''])
    ws2.append(['总资产（元）', 123456789012345678, ''])  # General 格式下显示为科学计数法
    wb.save(path)


def make_csv(path):
    lines = ['项目;期末余额;上年年末余额;变动']
    for i in range(1, 21):
        lines.append(f'{ITEMS[i % 8]};"{amount(i, 1):,.2f}";"{amount(i, 2):,.2f}";{(i % 9) * 1.5:.1f}%')
    with open(path, 'wb') as f:
        f.write('\r\n'.join(lines).encode('gbk'))


def convert(src, fmt):
    with tempfile.TemporaryDirectory() as profile:
        subprocess.run(
            ['soffice', f'-env:UserInstallation=file://{profile}', '--headless', '--convert-to', fmt, '--outdir', HERE, src],
            check=True,
            capture_output=True,
        )


if __name__ == '__main__':
    make_docx(os.path.join(HERE, 'report.docx'))
    make_xlsx(os.path.join(HERE, 'report.xlsx'))
    make_csv(os.path.join(HERE, 'report-gbk.csv'))
    convert(os.path.join(HERE, 'report.docx'), 'doc:MS Word 97')
    convert(os.path.join(HERE, 'report.xlsx'), 'xls:MS Excel 97')
    convert(os.path.join(HERE, 'report.xlsx'), 'ods')
    print(sorted(os.listdir(HERE)))
